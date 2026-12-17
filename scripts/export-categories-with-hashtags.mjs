import fs from "fs";

const wrapped = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/agent-tools/7affc184-90c8-4369-9264-411272c78662.txt",
    "utf8"
  )
);
const text = wrapped.result;
const start = text.indexOf("[{\"id\"");
const end = text.lastIndexOf("}]");
if (start < 0 || end < 0) {
  console.error("array not found");
  process.exit(1);
}
const rows = JSON.parse(text.slice(start, end + 2));

function parseHashtags(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((h) => {
      if (!h || typeof h !== "object") return null;
      const label = String(h.label ?? "").trim();
      if (!label) return null;
      return {
        id: h.id ?? null,
        label: label.replace(/^#+/, ""),
      };
    })
    .filter(Boolean);
}

const byId = new Map();
for (const r of rows) {
  const ownHashtags = parseHashtags(r.form_hashtags);
  byId.set(r.id, {
    id: r.id,
    parentId: r.parent_id,
    name: r.name,
    sortOrder: r.sort_order,
    isActive: r.is_active,
    systemKey: r.system_key ?? null,
    imagePath: r.image_path ?? null,
    hashtags: ownHashtags.map((h) => h.label),
    formHashtags: ownHashtags,
    children: [],
  });
}

const roots = [];
for (const r of rows) {
  const node = byId.get(r.id);
  if (r.parent_id && byId.has(r.parent_id)) {
    byId.get(r.parent_id).children.push(node);
  } else {
    roots.push(node);
  }
}

const sortRec = (nodes) => {
  nodes.sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko")
  );
  for (const n of nodes) sortRec(n.children);
};
sortRec(roots);

// 4단계+ 조상 해시태그 상속 (앱 resolveInventoryCategoryFormHashtags 와 동일 취지)
function depthOf(id) {
  let d = 0;
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    d += 1;
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return d;
}

function ancestorChain(id) {
  const chain = [];
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.push(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return chain; // self ... root
}

function mergeHashtagLabels(layers) {
  const out = [];
  const seen = new Set();
  for (const layer of layers) {
    for (const label of layer) {
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(label);
    }
  }
  return out;
}

function effectiveHashtags(node) {
  const chain = ancestorChain(node.id); // self first
  const selfDepth = depthOf(node.id);
  // 자신 + 깊이 4 이상 조상
  const layers = [];
  // ancestors first (farther first), then self — mergeInheritedHashtags uses layer order
  const ancestors = chain.slice(1).reverse(); // root -> parent
  const inheritedLayers = ancestors
    .filter((a) => depthOf(a.id) >= 4)
    .map((a) => a.hashtags);
  layers.push(...inheritedLayers);
  layers.push(node.hashtags);
  return mergeHashtagLabels(layers);
}

function prune(nodes) {
  return nodes.map((n) => {
    const eff = effectiveHashtags(n);
    const base = {
      id: n.id,
      name: n.name,
      sortOrder: n.sortOrder,
      isActive: n.isActive,
    };
    if (n.systemKey) base.systemKey = n.systemKey;
    if (n.imagePath) base.imagePath = n.imagePath;
    if (n.hashtags.length > 0) base.hashtags = n.hashtags;
    // 상속 포함 실효 해시태그 (검색에 쓰이는 쪽)
    if (eff.length > 0) base.effectiveHashtags = eff;
    if (n.children.length > 0) base.children = prune(n.children);
    return base;
  });
}

const tree = prune(roots);

const withHashtags = rows.filter(
  (r) => Array.isArray(r.form_hashtags) && r.form_hashtags.length > 0
).length;

const flatHashtagIndex = [];
for (const r of rows) {
  const tags = parseHashtags(r.form_hashtags);
  if (tags.length === 0) continue;
  // path
  const parts = [];
  let cur = byId.get(r.id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  flatHashtagIndex.push({
    id: r.id,
    path: parts.join(" › "),
    hashtags: tags.map((t) => t.label),
  });
}
flatHashtagIndex.sort((a, b) => a.path.localeCompare(b.path, "ko"));

const fullOut = {
  exportedAt: new Date().toISOString(),
  totalCount: rows.length,
  categoriesWithOwnHashtags: withHashtags,
  categories: tree,
};

const structureOut = {
  exportedAt: fullOut.exportedAt,
  totalCount: rows.length,
  categoriesWithOwnHashtags: withHashtags,
  categories: tree.map(function simplify(n) {
    const o = { name: n.name };
    if (n.hashtags?.length) o.hashtags = n.hashtags;
    if (n.effectiveHashtags?.length && (!n.hashtags || n.effectiveHashtags.join() !== n.hashtags.join())) {
      o.effectiveHashtags = n.effectiveHashtags;
    }
    if (n.children?.length) o.children = n.children.map(simplify);
    return o;
  }),
};

fs.writeFileSync(
  "c:/project/rtb-system-frontend/inventory-categories-tree.json",
  JSON.stringify(fullOut, null, 2),
  "utf8"
);
fs.writeFileSync(
  "c:/project/rtb-system-frontend/inventory-categories-structure.json",
  JSON.stringify(structureOut, null, 2),
  "utf8"
);
fs.writeFileSync(
  "c:/project/rtb-system-frontend/inventory-categories-hashtags.json",
  JSON.stringify(
    {
      exportedAt: fullOut.exportedAt,
      count: flatHashtagIndex.length,
      categories: flatHashtagIndex,
    },
    null,
    2
  ),
  "utf8"
);

console.log(
  JSON.stringify(
    {
      total: rows.length,
      withOwnHashtags: withHashtags,
      sample: flatHashtagIndex.find((x) => x.path.includes("L렌치")) ?? flatHashtagIndex[0],
    },
    null,
    2
  )
);
