// Offline only. Supply a list_migrations JSON export to update the comparison.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const JSZip = require("jszip");
const { sources, bundle } = require("./inventory-final-sql.cjs");
const comparison = "inventory-final-migrations.json";
const sha = data => createHash("sha256").update(data).digest("hex");
function compare(file) {
    const remote = JSON.parse(fs.readFileSync(file, "utf8")).migrations;
    const local = fs.readdirSync("supabase/migrations").filter(n => n.endsWith(".sql")).map(n => {
        const [, version, name] = /^(\d+)_(.+)\.sql$/.exec(n);
        return { version, name };
    });
    const names = new Set([...local,...remote].map(row => row.name));
    const rows = [...names].sort().map(name => {
        const versions = list => list.filter(r => r.name === name).map(r => r.version).sort();
        const a = versions(local), b = versions(remote);
        const status = !a.length ? "remoteOnly" : !b.length ? "localOnly" :
            a.join() === b.join() ? "equal" : "versionDiff";
        return { name, local:a, remote:b, status };
    });
    const counts = {local:local.length, remote:remote.length};
    for (const {status} of rows) counts[status] = (counts[status] ?? 0)+1;
    console.log(counts, rows.filter(r => r.name.includes("inventory")));
    fs.writeFileSync(comparison, JSON.stringify({counts,rows},null,2)+"\n");
}

async function pack() {
    const files = new Set([
        "inventory-final-verification-report.md", "inventory-deployment-guide.md", comparison,
        "inventory-phase3-api-guide.md", "src/utils/koreanChosung.ts",
        "inventory-phase1-precheck.sql", "supabase/phase2-3/inventory-phase2-3-precheck.sql",
        "supabase/inventory-final-cutover.sql", ...sources.map(n => `supabase/${n}`),
        "supabase/phase2-1/post_cutover_permissions.sql","supabase/phase2-2/post_cutover_permissions.sql",
        "src/App.tsx", "src/lib/inventoryApi.ts", "src/pages/Materials/MaterialStatusPage.tsx",
        "scripts/inventory-final-sql.cjs", "scripts/inventory-final-review.cjs",
        "scripts/phase4-capture.mjs","scripts/phase4-fix-capture.mjs",
    ]);
    for (const dir of ["src/pages/Materials/inventory","src/pages/Materials/inventory/transfer","tests"]) {
        for (const file of fs.readdirSync(dir)) {
            if (dir === "tests" ? /^inventory-(phase[234]|final).*\.cjs$/.test(file) : /\.tsx?$/.test(file)) {
                files.add(`${dir}/${file}`);
            }
        }
    }
    const boot = fs.readFileSync("tests/inventory-phase2-3.test.cjs","utf8");
    for (const [,base] of boot.matchAll(/"(\d{14}_inventory_\w+)"/g)) files.add(`supabase/migrations/${base}.sql`);
    assert.equal(fs.readFileSync("supabase/inventory-final-cutover.sql","utf8").replace(/\r\n/g,"\n"), bundle());
    const archive = new JSZip(), hashes = {};
    for (const path of [...files].sort()) {
        const bytes = fs.readFileSync(path);
        hashes[path] = sha(bytes);
        archive.file(path,bytes,{createFolders:false});
    }
    archive.file("SHA256SUMS.txt",Object.entries(hashes).map(([p,h]) => `${h}  ${p}\n`).join(""));
    const name = "RTB-inventory-final-review.zip";
    const zip = await archive.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
    fs.writeFileSync(name,zip);
    const verified = await JSZip.loadAsync(fs.readFileSync(name), {checkCRC32:true});
    assert.equal(Object.keys(verified.files).length,files.size+1);
    for (const path of files) assert.equal(sha(await verified.file(path).async("nodebuffer")),hashes[path]);
    console.log(name, zip.length, files.size+1, "entries, CRC and SHA-256 OK", sha(zip));
}
if (process.argv[2]) compare(process.argv[2]);
else pack().catch(error => { console.error(error); process.exitCode = 1; });
