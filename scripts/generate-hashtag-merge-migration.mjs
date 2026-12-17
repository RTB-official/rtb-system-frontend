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
    .replace(/\s+/g, " ")
    .trim();
}

function storeLabel(v) {
  const label = normalizeLabel(v);
  return label ? `#${label}` : "";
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

const updates = [];
let matched = 0;
let missing = 0;
let pathMismatch = 0;
let addTagCount = 0;
let keepTagCount = 0;
let skipDupTagCount = 0;

for (const row of payload.categories) {
  const db = byId.get(row.id);
  if (!db) {
    missing += 1;
    continue;
  }
  if (db.path !== row.path) {
    pathMismatch += 1;
    continue;
  }
  matched += 1;

  const existing = parseExisting(db.form_hashtags);
  const existingKeys = new Set(existing.map((h) => dedupeKey(h.label)));
  const merged = existing.map((h) => ({
    id: h.id || `hashtag-${crypto.randomUUID()}`,
    label: storeLabel(h.label),
  }));

  for (const tag of row.hashtags ?? []) {
    const label = normalizeLabel(tag);
    if (!label) continue;
    const key = dedupeKey(label);
    if (existingKeys.has(key)) {
      skipDupTagCount += 1;
      continue;
    }
    existingKeys.add(key);
    merged.push({ id: `hashtag-${crypto.randomUUID()}`, label: storeLabel(label) });
    addTagCount += 1;
  }
  keepTagCount += existing.length;

  updates.push({
    id: row.id,
    path: row.path,
    formHashtags: merged,
  });
}

if (missing || pathMismatch) {
  console.error("Abort: missing=", missing, "pathMismatch=", pathMismatch);
  process.exit(1);
}

const payloadSql = JSON.stringify(updates).replace(/'/g, "''");

const sql = `-- 카테고리 해시태그 일괄 병합 (formHashtags만 변경, 그 외 metadata/구조 유지)
-- source: RTB-inventory-hashtags.json
-- matched=${matched}, addTags=${addTagCount}, keepTags=${keepTagCount}, skipDups=${skipDupTagCount}

CREATE OR REPLACE FUNCTION public.inventory_category_path_joined(p_id uuid, p_sep text)
RETURNS text
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE chain AS (
        SELECT c.id, c.parent_id, c.name, 1 AS depth
        FROM public.inventory_categories c
        WHERE c.id = p_id
        UNION ALL
        SELECT p.id, p.parent_id, p.name, chain.depth + 1
        FROM public.inventory_categories p
        JOIN chain ON p.id = chain.parent_id
        WHERE chain.depth < 20
    )
    SELECT string_agg(name, p_sep ORDER BY depth DESC)
    FROM chain;
$$;

CREATE OR REPLACE FUNCTION public.inventory_merge_category_hashtags_batch(p_updates jsonb)
RETURNS TABLE(updated_count int, skipped_count int, mismatch_count int)
LANGUAGE plpgsql
AS $$
DECLARE
    v_row jsonb;
    v_id uuid;
    v_path text;
    v_actual text;
    v_updated int := 0;
    v_skipped int := 0;
    v_mismatch int := 0;
    v_tags jsonb;
BEGIN
    IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'array' THEN
        RAISE EXCEPTION 'updates 배열이 필요합니다';
    END IF;

    FOR v_row IN SELECT value FROM jsonb_array_elements(p_updates)
    LOOP
        v_id := (v_row->>'id')::uuid;
        v_path := v_row->>'path';
        v_tags := v_row->'formHashtags';

        IF NOT EXISTS (SELECT 1 FROM public.inventory_categories c WHERE c.id = v_id) THEN
            v_mismatch := v_mismatch + 1;
            CONTINUE;
        END IF;

        -- 해시태그 JSON 경로 구분자( › )로 대조
        v_actual := public.inventory_category_path_joined(v_id, ' › ');
        IF v_actual IS DISTINCT FROM v_path THEN
            v_mismatch := v_mismatch + 1;
            RAISE WARNING 'path mismatch id=% expected=% actual=%', v_id, v_path, v_actual;
            CONTINUE;
        END IF;

        -- formHashtags만 교체(병합 결과는 앱에서 계산). 다른 metadata 키는 유지.
        UPDATE public.inventory_categories c
        SET metadata = jsonb_set(
                COALESCE(c.metadata, '{}'::jsonb),
                '{formHashtags}',
                COALESCE(v_tags, '[]'::jsonb),
                true
            ),
            updated_at = now()
        WHERE c.id = v_id;

        IF FOUND THEN
            v_updated := v_updated + 1;
        ELSE
            v_skipped := v_skipped + 1;
        END IF;
    END LOOP;

    IF v_mismatch > 0 THEN
        RAISE EXCEPTION '해시태그 병합 중단: path/id 불일치 %건', v_mismatch;
    END IF;

    updated_count := v_updated;
    skipped_count := v_skipped;
    mismatch_count := v_mismatch;
    RETURN NEXT;
END;
$$;

DO $$
DECLARE
    v_result record;
    v_payload jsonb := '${payloadSql}'::jsonb;
BEGIN
    SELECT * INTO v_result
    FROM public.inventory_merge_category_hashtags_batch(v_payload);
    RAISE NOTICE 'hashtag merge: updated=%, skipped=%, mismatch=%',
        v_result.updated_count, v_result.skipped_count, v_result.mismatch_count;
END $$;
`;

const outPath =
  "c:/project/rtb-system-frontend/supabase/migrations/20261217110000_inventory_category_hashtags_merge.sql";
fs.writeFileSync(outPath, sql, "utf8");

fs.writeFileSync(
  "c:/project/rtb-system-frontend/hashtag-merge-validation.json",
  JSON.stringify(
    {
      payloadCount: payload.categories.length,
      matchedCount: matched,
      missingCount: missing,
      pathMismatchCount: pathMismatch,
      categoriesUpdated: updates.length,
      keepTagCount,
      addTagCount,
      skipDupTagCount,
    },
    null,
    2
  ),
  "utf8"
);

console.log(
  JSON.stringify(
    {
      wrote: outPath,
      bytes: fs.statSync(outPath).size,
      matched,
      updates: updates.length,
      addTagCount,
      keepTagCount,
      skipDupTagCount,
    },
    null,
    2
  )
);
