import fs from "fs";
import crypto from "crypto";

const payload = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/attachments/c2d6cd42-91fd-4160-8de0-baaa8c8b1e70/RTB-inventory-hashtags.json",
    "utf8"
  )
);

const wrapped = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/agent-tools/b9ee2e85-bb5d-412c-825f-6df8e552e346.txt",
    "utf8"
  )
);
const text = wrapped.result;
const start = text.indexOf("[{\"id\"");
const end = text.lastIndexOf("}]");
const dbRows = JSON.parse(text.slice(start, end + 2));
const byId = new Map(dbRows.map((r) => [r.id, r]));

function normalizeLabel(v) {
  return String(v ?? "")
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, " ");
}

function dedupeKey(v) {
  return normalizeLabel(v).toLowerCase().replace(/\s+/g, "");
}

function parseExisting(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((h) => {
      if (!h || typeof h !== "object") return null;
      const label = normalizeLabel(h.label);
      if (!label) return null;
      return {
        id: typeof h.id === "string" && h.id ? h.id : null,
        label,
      };
    })
    .filter(Boolean);
}

const matched = [];
const missing = [];
const pathMismatch = [];
let addTagCount = 0;
let keepTagCount = 0;
let skipDupTagCount = 0;

const mergePlan = [];

for (const row of payload.categories) {
  const db = byId.get(row.id);
  if (!db) {
    missing.push({ id: row.id, path: row.path, reason: "id_not_found" });
    continue;
  }
  if (db.path !== row.path) {
    pathMismatch.push({
      id: row.id,
      expected: row.path,
      actual: db.path,
    });
    continue;
  }

  const existing = parseExisting(db.form_hashtags);
  const existingKeys = new Set(existing.map((h) => dedupeKey(h.label)));
  const merged = existing.map((h) => ({
    id: h.id || `hashtag-${crypto.randomUUID()}`,
    label: h.label,
  }));
  let added = 0;
  for (const tag of row.hashtags ?? []) {
    const label = normalizeLabel(tag);
    if (!label) continue;
    const key = dedupeKey(label);
    if (existingKeys.has(key)) {
      skipDupTagCount += 1;
      continue;
    }
    existingKeys.add(key);
    merged.push({ id: `hashtag-${crypto.randomUUID()}`, label });
    added += 1;
  }

  keepTagCount += existing.length;
  addTagCount += added;
  matched.push({
    id: row.id,
    path: row.path,
    before: existing.length,
    after: merged.length,
    added,
  });
  if (added > 0 || existing.length !== merged.length) {
    mergePlan.push({ id: row.id, formHashtags: merged, added });
  } else if (existing.length === 0 && (row.hashtags ?? []).length === 0) {
    // nothing
  } else if (added === 0) {
    // already complete — still "matched"
  }
}

const report = {
  payloadCount: payload.categories.length,
  matchedCount: matched.length,
  missingCount: missing.length,
  pathMismatchCount: pathMismatch.length,
  categoriesNeedingUpdate: mergePlan.length,
  keepTagCount,
  addTagCount,
  skipDupTagCount,
  missing: missing.slice(0, 50),
  pathMismatch: pathMismatch.slice(0, 50),
  sampleUpdates: mergePlan.slice(0, 5).map((m) => ({
    id: m.id,
    added: m.added,
    tags: m.formHashtags.map((t) => t.label),
  })),
};

fs.writeFileSync(
  "c:/project/rtb-system-frontend/hashtag-merge-validation.json",
  JSON.stringify(report, null, 2),
  "utf8"
);
fs.writeFileSync(
  "c:/project/rtb-system-frontend/hashtag-merge-plan.json",
  JSON.stringify(
    {
      updates: mergePlan.map((m) => ({
        id: m.id,
        formHashtags: m.formHashtags,
      })),
    },
    null,
    2
  ),
  "utf8"
);

console.log(
  JSON.stringify(
    {
      payload: report.payloadCount,
      matched: report.matchedCount,
      missing: report.missingCount,
      pathMismatch: report.pathMismatchCount,
      needingUpdate: report.categoriesNeedingUpdate,
      addTags: report.addTagCount,
      keepTags: report.keepTagCount,
      skipDups: report.skipDupTagCount,
    },
    null,
    2
  )
);
if (missing.length) {
  console.log("MISSING sample:");
  for (const m of missing.slice(0, 20)) console.log(" -", m.path, m.id);
}
if (pathMismatch.length) {
  console.log("PATH MISMATCH sample:");
  for (const m of pathMismatch.slice(0, 20)) {
    console.log(" -", m.id);
    console.log("   expected:", m.expected);
    console.log("   actual  :", m.actual);
  }
}
