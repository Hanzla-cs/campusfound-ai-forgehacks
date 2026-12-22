import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// Captured read-only hosted ledger; not a live CLI dry-run. Refresh it before deploying.
const observed = [
  { version: "20261220183702", sha256: "7fb83aab626387c40643d692aafbdef729bfb48974559aedb008419740ac8c61" },
  { version: "20261220183703", sha256: "175280bc84736288d4c05cd5abd6e633da250b05ee8b52379dc9c1df651f1e0d" },
];
test("the two reviewed migrations are the only additions to the verified hosted baseline", async () => {
  const dir="supabase/migrations";
  const files=(await readdir(dir)).filter(x=>x.endsWith(".sql")).sort();
  assert.deepEqual(files, [
    "20261220183702_campusfound_foundation.sql",
    "20261220183703_rules_matching.sql",
    "20261221072112_core_recovery_engine.sql",
    "20261221210000_recovery_hardening_and_dropoff.sql",
  ]);
  const versions=files.map(f=>{
    const m=f.match(/^(\d{14})_.+\.sql$/); assert.ok(m, "valid 14-digit filename");
    return m[1];
  });
  assert.equal(new Set(versions).size, versions.length);
  for(const entry of observed){
    const file=files.find(f=>f.startsWith(entry.version+"_")); assert.ok(file);
    const content=(await readFile(dir+"/"+file, "utf8")).replaceAll("\r\n", "\n");
    assert.equal(createHash("sha256").update(content).digest("hex"),entry.sha256);
  }
  assert.deepEqual(versions.filter(v=>!observed.some(o=>o.version===v)),["20261221072112","20261221210000"]);
  assert.ok(versions.at(-1)! > observed.at(-1)!.version);
});
