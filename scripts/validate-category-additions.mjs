import fs from "fs";

const additions = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/attachments/c2d6cd42-91fd-4160-8de0-baaa8c8b1e70/RTB-inventory-additions.json",
    "utf8"
  )
);

const wrapped = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/agent-tools/c1bbe7a3-63a5-4782-80cb-a5da36ad1f51.txt",
    "utf8"
  )
);
const text = wrapped.result;
const start = text.indexOf("[{\"id\"");
const end = text.lastIndexOf("}]");
const dbRows = JSON.parse(text.slice(start, end + 2));

const byId = new Map(dbRows.map((r) => [r.id, r]));
const childrenByParent = new Map();
for (const r of dbRows) {
  const key = r.parent_id ?? "__ROOT__";
  if (!childrenByParent.has(key)) childrenByParent.set(key, []);
  childrenByParent.get(key).push(r);
}

function pathOf(id) {
  const parts = [];
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    cur = cur.parent_id ? byId.get(cur.parent_id) : null;
  }
  return parts.join("/");
}

function depthOf(id) {
  let d = 0;
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    d += 1;
    cur = cur.parent_id ? byId.get(cur.parent_id) : null;
  }
  return d;
}

function findChild(parentId, name) {
  const key = parentId ?? "__ROOT__";
  return (childrenByParent.get(key) ?? []).find((c) => c.name === name) ?? null;
}

const MAX_DEPTH = 5;
const errors = [];
const warnings = [];
const toInsert = [];
const reused = [];
const leafWithItemsBecomingParent = [];

function walk(nodes, parentId, parentPath, depth) {
  for (const node of nodes) {
    const existing = findChild(parentId, node.name);
    const fullPath = parentPath ? `${parentPath}/${node.name}` : node.name;
    const hasKids = Array.isArray(node.children) && node.children.length > 0;

    if (existing) {
      reused.push({
        id: existing.id,
        path: fullPath,
        item_count: existing.item_count,
      });
      if (hasKids) {
        if (
          existing.item_count > 0 ||
          existing.has_form_fields ||
          existing.has_buttons ||
          existing.has_image
        ) {
          // Adding children under an existing leaf that has items/settings
          const existingKids = childrenByParent.get(existing.id) ?? [];
          if (existingKids.length === 0) {
            leafWithItemsBecomingParent.push({
              id: existing.id,
              path: fullPath,
              item_count: existing.item_count,
              has_form_fields: existing.has_form_fields,
              has_buttons: existing.has_buttons,
              has_image: existing.has_image,
            });
          }
        }
        walk(node.children, existing.id, fullPath, depth + 1);
      }
      continue;
    }

    if (depth > MAX_DEPTH) {
      errors.push(`depth>${MAX_DEPTH}: ${fullPath}`);
      continue;
    }

    toInsert.push({
      name: node.name,
      parentId,
      parentPath: parentPath || null,
      fullPath,
      depth,
      willHaveChildren: hasKids,
    });

    // Simulate insert for sibling uniqueness within this run
    const fakeId = `NEW:${fullPath}`;
    const fake = {
      id: fakeId,
      parent_id: parentId,
      name: node.name,
      sort_order: 9999,
      item_count: 0,
      has_form_fields: false,
      has_buttons: false,
      has_image: false,
    };
    byId.set(fakeId, fake);
    const key = parentId ?? "__ROOT__";
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(fake);

    if (hasKids) {
      walk(node.children, fakeId, fullPath, depth + 1);
    }
  }
}

for (const block of additions.additions) {
  const { parentId, parentPath, children } = block;

  if (parentId == null && parentPath == null) {
    walk(children, null, "", 1);
    continue;
  }

  if (!parentId || !parentPath) {
    errors.push(`parentId/parentPath incomplete: ${JSON.stringify({ parentId, parentPath })}`);
    continue;
  }

  const parent = byId.get(parentId);
  if (!parent) {
    errors.push(`parentId not found: ${parentId} (${parentPath})`);
    continue;
  }

  const actualPath = pathOf(parentId);
  if (actualPath !== parentPath) {
    errors.push(
      `parentPath mismatch: expected "${parentPath}" got "${actualPath}" (id=${parentId})`
    );
    continue;
  }

  const parentDepth = depthOf(parentId);
  if (
    (parent.item_count > 0 || parent.has_form_fields || parent.has_buttons) &&
    (childrenByParent.get(parentId) ?? []).length === 0
  ) {
    leafWithItemsBecomingParent.push({
      id: parentId,
      path: parentPath,
      item_count: parent.item_count,
      has_form_fields: parent.has_form_fields,
      has_buttons: parent.has_buttons,
      has_image: parent.has_image,
      reason: "adding children under existing leaf parent",
    });
  }

  walk(children, parentId, parentPath, parentDepth + 1);
}

// Ambiguous duplicates: same name under same parent already handled by reuse.
// Check soft-similar names under same parent for review
const similar = [];
for (const ins of toInsert) {
  const siblings = childrenByParent.get(ins.parentId ?? "__ROOT__") ?? [];
  for (const s of siblings) {
    if (s.name === ins.name) continue;
    const a = s.name.replace(/\s+/g, "").toLowerCase();
    const b = ins.name.replace(/\s+/g, "").toLowerCase();
    if (a.includes(b) || b.includes(a)) {
      similar.push({
        newPath: ins.fullPath,
        existingSibling: s.name,
        existingId: s.id,
      });
    }
  }
}

const report = {
  dbCount: dbRows.length,
  proposedCount: additions.proposedCount,
  toInsertCount: toInsert.length,
  reusedCount: reused.length,
  errors,
  leafWithItemsBecomingParent,
  similarSample: similar.slice(0, 40),
  similarCount: similar.length,
  rootInserts: toInsert.filter((x) => x.parentId == null),
  depthBuckets: toInsert.reduce((acc, x) => {
    acc[x.depth] = (acc[x.depth] || 0) + 1;
    return acc;
  }, {}),
  insertSample: toInsert.slice(0, 20),
  insertTail: toInsert.slice(-10),
};

fs.writeFileSync(
  "c:/project/rtb-system-frontend/category-additions-validation.json",
  JSON.stringify(report, null, 2),
  "utf8"
);
console.log(JSON.stringify({
  errors: errors.length,
  toInsert: toInsert.length,
  reused: reused.length,
  leafRisk: leafWithItemsBecomingParent.length,
  similar: similar.length,
  roots: report.rootInserts,
  depthBuckets: report.depthBuckets,
}, null, 2));
if (errors.length) {
  console.error("ERRORS:");
  for (const e of errors) console.error(" -", e);
}
if (leafWithItemsBecomingParent.length) {
  console.error("LEAF->PARENT RISKS:");
  for (const e of leafWithItemsBecomingParent.slice(0, 30)) {
    console.error(" -", JSON.stringify(e));
  }
}
