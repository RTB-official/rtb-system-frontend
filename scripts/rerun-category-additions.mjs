import fs from "fs";

const additions = JSON.parse(
  fs.readFileSync(
    "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/attachments/c2d6cd42-91fd-4160-8de0-baaa8c8b1e70/RTB-inventory-additions.json",
    "utf8"
  )
);
const payloadSql = JSON.stringify(additions.additions).replace(/'/g, "''");
const sql = `SELECT * FROM public.inventory_apply_category_additions('${payloadSql}'::jsonb);`;
const out =
  "C:/Users/goflz/.cursor/projects/c-project-rtb-system-frontend/agent-tools/rerun-additions.sql";
fs.writeFileSync(out, sql, "utf8");
console.log("wrote", out, fs.statSync(out).size);
