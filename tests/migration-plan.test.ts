import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// Captured read-only hosted ledger, 2026-12-23, after the reviewed corrections were applied. Refresh it before deploying.
const observed = [
  { version: "20261220183702", sha256: "7fb83aab626387c40643d692aafbdef729bfb48974559aedb008419740ac8c61" },
  { version: "20261220183703", sha256: "175280bc84736288d4c05cd5abd6e633da250b05ee8b52379dc9c1df651f1e0d" },
  { version: "20261221072112", sha256: "f339527751f9bd5b774b30b4704107cdd03fc6149c14868b2ab7964211f30285" },
  { version: "20261221210000", sha256: "1752078f9986f02a39fd335dbfd849f9c135ecc2138571db1f245fbf4b996637" },
  { version: "20261223180027", sha256: "ca6e3e3787e0b92a9a6e8c3c09e4cd14b22626c13ba46f53e0513a03db40bf39" },
];
// Proposed and tested locally only. Each needs the project owner's own approval.
const proposed = ["20261224010000", "20261224020000", "20261224030000", "20261224040000"];
test("every waiting migration has a way back", async () => {
  const waiting = (await readdir("supabase/migrations")).filter((x) => proposed.some((v) => x.startsWith(v))).sort();
  assert.deepEqual((await readdir("supabase/rollback")).sort(), waiting);
});
test("the five hosted migrations are unchanged, and only the proposed ones are waiting", async () => {
  const dir="supabase/migrations";
  const files=(await readdir(dir)).filter(x=>x.endsWith(".sql")).sort();
  assert.deepEqual(files, [
    "20261220183702_campusfound_foundation.sql",
    "20261220183703_rules_matching.sql",
    "20261221072112_core_recovery_engine.sql",
    "20261221210000_recovery_hardening_and_dropoff.sql",
    "20261223180027_recovery_corrections.sql",
    "20261224010000_wider_ai_search.sql",
    "20261224020000_retry_safe_saves.sql",
    "20261224030000_recorder_cannot_approve_alone.sql",
    "20261224040000_require_request_key.sql",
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
  assert.deepEqual(versions, [...observed.map(o=>o.version), ...proposed]);
});
