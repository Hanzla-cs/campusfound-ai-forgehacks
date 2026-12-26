import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// Captured read-only hosted ledger, 2026-12-26, after the contested claims rule was applied. Refresh it before deploying.
const observed = [
  { version: "20261220183702", sha256: "7fb83aab626387c40643d692aafbdef729bfb48974559aedb008419740ac8c61" },
  { version: "20261220183703", sha256: "175280bc84736288d4c05cd5abd6e633da250b05ee8b52379dc9c1df651f1e0d" },
  { version: "20261221072112", sha256: "f339527751f9bd5b774b30b4704107cdd03fc6149c14868b2ab7964211f30285" },
  { version: "20261221210000", sha256: "1752078f9986f02a39fd335dbfd849f9c135ecc2138571db1f245fbf4b996637" },
  { version: "20261223180027", sha256: "ca6e3e3787e0b92a9a6e8c3c09e4cd14b22626c13ba46f53e0513a03db40bf39" },
  { version: "20261224072429", sha256: "a3590e4aee318e337ec2ff94ebaf9e9df7cfb70c47f0fc5182ab2fa1e7e85fc0" },
  { version: "20261224072544", sha256: "fac9b25329bb862c4422a09efd58d0525215a2271ed77de8c881f9bd3449e485" },
  { version: "20261224072631", sha256: "50eb56ef5276d429db60d87579faf2651636a4ddb7f115ea7505490944c728f2" },
  { version: "20261225003356", sha256: "f06a3c98238add92ae3f071f4fae1188b47f9dd0af51af0e931cddf9d2c643db" },
  { version: "20261226022935", sha256: "49be83642bdff9a949c37fd4585348878170fb63145d8110366ad99b13471044" },
];
// Tested locally only. It needs the project owner's own approval once the new app is stable. It waits outside supabase/migrations, where no
// migration command can find it.
const waiting = ["20261224080000_require_request_key.sql"];
const release = ["20261224072429", "20261224072544", "20261224072631", "20261225003356", "20261226022935"];
test("every migration of this release has a way back", async () => {
  const reversible = (await readdir("supabase/migrations")).filter((x) => release.some((v) => x.startsWith(v))).sort();
  assert.deepEqual((await readdir("supabase/rollback")).sort(), [...reversible, ...waiting].sort());
  assert.deepEqual((await readdir("supabase/pending")).sort(), waiting);
});
test("the ten hosted migrations are unchanged, and no other can be applied by accident", async () => {
  const dir="supabase/migrations";
  const files=(await readdir(dir)).filter(x=>x.endsWith(".sql")).sort();
  assert.deepEqual(files, [
    "20261220183702_campusfound_foundation.sql",
    "20261220183703_rules_matching.sql",
    "20261221072112_core_recovery_engine.sql",
    "20261221210000_recovery_hardening_and_dropoff.sql",
    "20261223180027_recovery_corrections.sql",
    "20261224072429_wider_ai_search.sql",
    "20261224072544_retry_safe_saves.sql",
    "20261224072631_recorder_cannot_approve_alone.sql",
    "20261225003356_mentor_corrections.sql",
    "20261226022935_contested_claims_need_two.sql",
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
  assert.deepEqual(versions, observed.map(o=>o.version));
});
