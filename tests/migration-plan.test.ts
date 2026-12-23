import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// Captured read-only hosted ledger, 2026-12-21, after both reviewed migrations were applied. Refresh it before deploying.
const observed = [
  { version: "20261220183702", sha256: "7fb83aab626387c40643d692aafbdef729bfb48974559aedb008419740ac8c61" },
  { version: "20261220183703", sha256: "175280bc84736288d4c05cd5abd6e633da250b05ee8b52379dc9c1df651f1e0d" },
  { version: "20261221072112", sha256: "f339527751f9bd5b774b30b4704107cdd03fc6149c14868b2ab7964211f30285" },
  { version: "20261221210000", sha256: "1752078f9986f02a39fd335dbfd849f9c135ecc2138571db1f245fbf4b996637" },
];
// Written and tested locally. The project owner approves applying it to the hosted database separately.
const pending = ["20261224000000"];
test("the four hosted migrations are unchanged, and only the reviewed one is waiting", async () => {
  const dir="supabase/migrations";
  const files=(await readdir(dir)).filter(x=>x.endsWith(".sql")).sort();
  assert.deepEqual(files, [
    "20261220183702_campusfound_foundation.sql",
    "20261220183703_rules_matching.sql",
    "20261221072112_core_recovery_engine.sql",
    "20261221210000_recovery_hardening_and_dropoff.sql",
    "20261224000000_recovery_corrections.sql",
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
  assert.deepEqual(versions, [...observed.map(o=>o.version), ...pending]);
});
