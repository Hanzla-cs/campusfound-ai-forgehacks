import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// Captured read-only hosted ledger; not a live CLI dry-run. Refresh it before deploying.
const observed = [{version:"20261220183702", md5:"d921c1a217bc9416d902a6ce0586e4da", bytes:15070}];
test("reconciled migration filenames preserve hosted foundation and select only pending rules", async () => {
  const dir="supabase/migrations";
  const files=(await readdir(dir)).filter(x=>x.endsWith(".sql")).sort();
  assert.deepEqual(files,["20261220183702_campusfound_foundation.sql","20261220183703_rules_matching.sql"]);
  const versions=files.map(f=>{
    const m=f.match(/^(\d{14})_.+\.sql$/); assert.ok(m, "valid 14-digit filename");
    return m[1];
  });
  assert.equal(new Set(versions).size, versions.length);
  for(const entry of observed){
    const file=files.find(f=>f.startsWith(entry.version+"_")); assert.ok(file);
    const content=await readFile(dir+"/"+file);
    assert.equal(content.length,entry.bytes);
    assert.equal(createHash("md5").update(content).digest("hex"),entry.md5);
  }
  assert.deepEqual(versions.filter(v=>!observed.some(o=>o.version===v)),["20261220183703"]);
  assert.ok(versions.at(-1)! > observed.at(-1)!.version);
});
