import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { liveClient, RecoveryError, type RecoveryClient } from "../src/features/recovery/client";
import { FoundItemInput, LostReportInput, QuickIntakeInput, RulesMatchRequest, VerifyDepositInput } from "../src/types/contracts";
import { claimQueue } from "../src/lib/recovery-queue";
import { specificWords } from "../src/lib/matching/specific";
import { ClaimAction, ClaimSubmission, PickupPreviewRequest, PickupRedemption, StaffClaimDetail } from "../src/types/recovery";
import type { InventoryRecord } from "../src/types/contracts";

// The browser's live client against the real migrations in embedded PostgreSQL. A small stand-in
// replaces the HTTP routes: same request schemas, same database functions, same error codes.
// It proves the client and the database agree. It does not test real sign-in, HTTP or hosted Supabase.
const A = "11111111-1111-4111-8111-111111111111";
const USERS = { ana: "33333333-3333-4333-8333-333333333333", ben: "44444444-4444-4444-8444-444444444444", staff1: "55555555-5555-4555-8555-555555555555", staff2: "66666666-6666-4666-8666-666666666666" };
const DESK = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM = "id,institution_id,category,description,color,location_id,occurred_at,status,created_at";
const RECORD = `${ITEM},reference,received_at,received_location_id,storage_location`;
const db = new PGlite(), realFetch = globalThis.fetch;
let actor: keyof typeof USERS = "ana", queue: Promise<unknown> = Promise.resolve();
const sent: string[] = [];

async function sql<T>(text: string, args: unknown[] = []) { return (await db.query<T>(text, args)).rows; }
async function route(url: URL, method: string, raw: string | undefined, key?: string | null): Promise<unknown> {
  const p = url.pathname, id = p.split("/").find((x) => /^[0-9a-f-]{36}$/.test(x)), body = raw ? JSON.parse(raw) as unknown : undefined;
  const one = async (text: string, args: unknown[]) => (await sql<{ r: unknown }>(`select ${text} as r`, args))[0].r;
  if (method === "GET") {
    assert.ok(p === "/api/me" || url.searchParams.get("institutionId") === A, "every read names the institution");
    if (p === "/api/me") return { id: USERS[actor], memberships: [] };
    if (p === "/api/locations") return sql("select id,name from public.campus_locations order by name");
    if (p === "/api/dropoff-locations") return sql("select id,name from public.campus_locations where is_dropoff order by name");
    if (p === "/api/reports") return sql(`select ${ITEM} from public.lost_reports where owner_id=$1`, [USERS[actor]]);
    if (p === "/api/inventory") { const status = url.searchParams.get("status"); return sql(`select ${RECORD} from public.found_items where $1::text is null or status::text=$1 order by created_at ${status === "unverified" ? "asc" : "desc"}`, [status]); }
    if (p === `/api/inventory/${id}`) { const [found] = await sql(`select ${RECORD} from public.found_items where id=$1`, [id]); if (!found) throw Object.assign(new Error("missing"), { code: "404" }); return found; }
    if (p === "/api/recovery/claims/queue") {
      const waiting = await sql<{ d: unknown }>("select public.cf_claim_staff_detail($1,id) as d from public.claims where status in ('submitted','approved') order by created_at", [A]);
      return claimQueue(waiting.map(({ d }) => StaffClaimDetail.parse(d)), await sql<InventoryRecord>(`select ${RECORD} from public.found_items`));
    }
    if (p.endsWith("/matches")) return (await sql<Record<string, unknown>>("select * from public.cf_report_candidates($1,$2)", [A, id])).map(({ location_label, ...c }) => ({ ...c, score: Number(c.score), locationLabel: location_label ?? null }));
    if (p.startsWith("/api/reports/")) return (await sql(`select ${ITEM} from public.lost_reports where id=$1`, [id]))[0];
    if (p === "/api/recovery/claims") { const status = url.searchParams.get("status"); return sql("select id,institution_id,report_id,candidate_id,status,risk,created_at,updated_at from public.claims where $1::text is null or status::text=$1", [status]); }
    if (p.startsWith("/api/recovery/claims/")) return one("public.cf_claim_staff_detail($1,$2)", [A, id]);
    if (p === "/api/recovery/analytics") return one("public.cf_recovery_analytics($1)", [A]);
  }
  if (p === "/api/reports") { const x = LostReportInput.parse(body); const r = await one("public.cf_create_lost_report($1,$2,$3,$4,$5,$6,$7)", [A, x.category, x.description, x.color ?? null, x.locationId ?? null, x.occurredAt, key]); return (await sql(`select ${ITEM} from public.lost_reports where id=$1`, [r]))[0]; }
  if (p.endsWith("/matches")) { RulesMatchRequest.parse(body); await one("public.cf_run_rules_match($1,$2)", [A, id]); const candidates = await route(new URL(`${p}?institutionId=${A}`, url), "GET", undefined) as unknown[]; return { state: candidates.length ? "matched" : "no_match", method: "rules_only", version: "rules-v2", candidates }; }
  if (p === "/api/recovery/claims") { const x = ClaimSubmission.parse(body); return { id: await one("public.cf_submit_claim($1,$2,$3,$4,$5,$6,$7)", [A, x.reportId, x.candidateId, x.privateEvidence.details, x.privateEvidence.context ?? null, x.privateEvidence.provenance ?? null, key]), status: "submitted" }; }
  if (p.endsWith("/actions")) {
    const x = ClaimAction.parse(body);
    if (x.action === "issue_pickup") return (await sql("select * from public.cf_issue_pickup($1,$2)", [A, id]))[0];
    if (x.action === "withdraw" || x.action === "revoke") return { status: await one("public.cf_cancel_claim($1,$2,$3)", [A, id, x.action]) };
    if (x.action === "reopen") return { status: await one("public.cf_reopen_claim($1,$2)", [A, id]) };
    return { status: await one("public.cf_review_claim($1,$2,$3,$4,$5)", [A, id, x.action, x.action === "reject" ? [] : x.checks, x.action === "reject" ? x.reason : null]) };
  }
  if (p.endsWith("/close")) return { status: await one("public.cf_close_report($1,$2)", [A, id]) };
  if (p === "/api/recovery/pickup/preview") { const x = PickupPreviewRequest.parse(body); return (await sql("select * from public.cf_pickup_preview($1,$2)", [A, x.token]))[0]; }
  if (p === "/api/recovery/pickup/redeem") { const x = PickupRedemption.parse(body); return (await sql("select * from public.cf_redeem_pickup($1,$2,$3)", [A, x.token, x.identityChecked]))[0]; }
  if (p === "/api/inventory") { const x = FoundItemInput.parse(body); const r = await one("public.cf_register_found_item($1,$2,$3,$4,$5,$6,$7,$8,$9)", [A, x.category, x.description, x.color ?? null, x.locationId ?? null, x.occurredAt, x.privateEvidence, x.custodyNote ?? null, key]); return (await sql(`select ${RECORD} from public.found_items where id=$1`, [r]))[0]; }
  if (p === "/api/inventory/quick-intake") { const x = QuickIntakeInput.parse(body); const r = await one("public.cf_quick_intake($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [A, x.category, x.receivedLocationId, x.custodyConfirmed, x.color ?? null, x.description ?? null, x.foundLocationId ?? null, x.foundAt ?? null, x.storageLocation ?? null, key]); return (await sql(`select ${RECORD} from public.found_items where id=$1`, [r]))[0]; }
  if (p.endsWith("/verify")) { const x = VerifyDepositInput.parse(body); return { status: await one("public.cf_verify_deposit($1,$2,$3,$4,$5,$6,$7)", [A, id, x.description, x.privateEvidence, x.storageLocation, x.category ?? null, x.color ?? null]) }; }
  throw new Error(`no such route: ${method} ${p}`);
}
const CODES: Record<string, string> = { CF409: "CONFLICT", CF422: "ALREADY_SAVED", CF429: "RATE_LIMITED", "42501": "FORBIDDEN", "22023": "INVALID_INPUT", "23505": "CONFLICT", "404": "NOT_FOUND" };
const stand = (input: unknown, init?: RequestInit) => {
  const work = queue.then(async () => {
    const url = new URL(String(input), "http://local"), method = init?.method ?? "GET";
    sent.push(`${method} ${url.pathname}${url.search}`);
    await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [USERS[actor]]); await db.exec("set role authenticated");
    try { return Response.json({ data: await route(url, method, init?.body as string | undefined, new Headers(init?.headers).get("idempotency-key")), error: null }); }
    catch (e) { const code = CODES[(e as { code?: string }).code ?? ""]; if (!code) { console.error(e); throw e; } return Response.json({ data: null, error: { code, message: "refused" } }); }
  });
  queue = work.catch(() => {});
  return work;
};
const as = async <T,>(who: keyof typeof USERS, act: (c: RecoveryClient) => Promise<T>) => { actor = who; return act(liveClient(A)); };
const refused = (code: string) => (e: unknown) => e instanceof RecoveryError && e.code === code;
const now = () => new Date(Date.now() - 60_000).toISOString();

before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email varchar(255));
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth,public to authenticated,anon; grant execute on function auth.uid() to authenticated,anon;
    create table storage.buckets(id text primary key,name text not null,public boolean not null,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner_id text); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;`);
  for (const f of (await readdir("supabase/migrations")).filter((x) => x.endsWith(".sql")).sort()) await db.exec(await readFile(`supabase/migrations/${f}`, "utf8"));
  await db.query("insert into public.institutions(id,name) values($1,'Demo A')", [A]);
  for (const [name, id] of Object.entries(USERS)) {
    await db.query("insert into auth.users values($1,$2)", [id, `${name}@campus.example`]);
    await db.query("insert into public.memberships(institution_id,user_id,role) values($1,$2,$3)", [A, id, name.startsWith("staff") ? "staff" : "student"]);
  }
  await db.query("insert into public.campus_locations(id,institution_id,name,is_dropoff) values($1,$2,'Library desk',true)", [DESK, A]);
  globalThis.fetch = stand as typeof fetch;
});
after(async () => { globalThis.fetch = realFetch; await db.close(); });

const proof = { details: "Letter M scratched inside the left cushion", context: "Left on a table in the library", provenance: "Shop receipt with the model name" };
const lost = (who: "ana" | "ben") => as(who, (c) => c.createReport({ category: "electronics", description: "Folding headphones with braided cable", color: "Silver", occurredAt: now() }, randomUUID()));

test("the whole journey: drop-off, match, two claims, two reviewers, one handover", async () => {
  assert.deepEqual(await as("ana", (c) => c.desks()), [{ id: DESK, name: "Library desk" }]);
  const item = await as("staff1", (c) => c.quickIntake({ category: "electronics", receivedLocationId: DESK, color: "Silver" }, randomUUID()));
  assert.equal(item.status, "unverified");
  const ana = await lost("ana"), ben = await lost("ben");
  assert.equal((await as("ana", (c) => c.matches(ana.id))).state, "not_run");
  assert.equal((await as("ana", (c) => c.runMatches(ana.id))).state, "no_match", "an unchecked item stays hidden");

  await as("staff1", (c) => c.verifyDeposit(item.id, { description: "Folding headphones, braided cable", privateEvidence: "Scratched letter M", storageLocation: "Drawer 2" }));
  await assert.rejects(as("staff2", (c) => c.verifyDeposit(item.id, { description: "Again", privateEvidence: "Again", storageLocation: "B" })), refused("CONFLICT"));

  for (const [who, report, details] of [["ana", ana, proof.details], ["ben", ben, "They are silver and they fold up"]] as const) {
    const found = await as(who, (c) => c.runMatches(report.id));
    assert.equal(found.state, "matched");
    assert.equal((await as(who, (c) => c.caseById(report.id))).stage, "match");
    await assert.rejects(as(who, (c) => c.submitClaim(report.id, found.candidates[0].id, { details }, randomUUID())), refused("INVALID_INPUT"));
    await as(who, (c) => c.submitClaim(report.id, found.candidates[0].id, { ...proof, details }, randomUUID()));
    assert.equal((await as(who, (c) => c.caseById(report.id))).stage, "review");
  }
  await assert.rejects(as("ana", (c) => c.createPass(ana.id)), refused("CONFLICT"));

  const queueOf = await as("staff1", (c) => c.claims());
  assert.equal(queueOf.length, 2);
  sent.length = 0;
  assert.equal(await as("staff1", (c) => c.pendingClaims()), 2);
  assert.deepEqual(sent, [`GET /api/recovery/analytics?institutionId=${A}`], "the menu count asks for totals only");
  assert.ok(queueOf.every((x) => x.competing === 1 && x.risk === "high" && x.item.id === item.id));
  const id = queueOf.find((x) => x.reportId === ana.id)!.id, other = queueOf.find((x) => x.reportId === ben.id)!.id;
  const checks = ["details_match", "context_match", "provenance_verified", "conflict_resolved"] as const;
  const detail = await as("staff1", (c) => c.claimById(id));
  assert.deepEqual([detail.evidence?.details, detail.deskRecord, detail.custodyNote, detail.flags, detail.otherClaimIds, detail.firstCheck], [proof.details, "Scratched letter M", "Drawer 2", ["competing_claim"], [other], null]);

  await assert.rejects(as("staff1", (c) => c.review(id, { action: "approve", checks: [...checks] })), refused("CONFLICT"), "one person can't approve alone");
  await as("staff1", (c) => c.review(id, { action: "verify", checks: [...checks] }));
  assert.equal((await as("staff1", (c) => c.claimById(id))).firstCheck?.mine, true);
  await assert.rejects(as("staff1", (c) => c.review(id, { action: "approve", checks: [...checks] })), refused("CONFLICT"));
  assert.equal((await as("staff2", (c) => c.claimById(id))).firstCheck?.mine, false);
  await as("staff2", (c) => c.review(id, { action: "approve", checks: [...checks] }));

  // A list answer holds nothing private, whoever reads the network traffic.
  assert.equal(JSON.stringify(queueOf).includes(proof.details) || JSON.stringify(queueOf).includes("Scratched letter M"), false);
  sent.length = 0;
  const waiting = await as("staff1", (c) => c.pickups());
  assert.deepEqual(waiting.map((x) => [x.id, x.item.description, x.item.category]), [[id, "Folding headphones, braided cable", "electronics"]]);
  assert.equal(sent.some((x) => /\/claims\/[0-9a-f-]{36}/.test(x)), false, "the handover list never opens a claim");
  assert.equal(JSON.stringify(waiting).includes(proof.details), false);
  assert.equal((await as("ben", (c) => c.caseById(ben.id))).notice, "rejected");
  assert.equal((await as("staff1", (c) => c.claimById(other))).rejectReason, "item_reserved_elsewhere");
  assert.equal((await as("ana", (c) => c.caseById(ana.id))).stage, "ready");
  await assert.rejects(as("ben", (c) => c.createPass(ben.id)), refused("CONFLICT"));

  const old = await as("ana", (c) => c.createPass(ana.id)), pass = await as("ana", (c) => c.createPass(ana.id));
  await assert.rejects(as("staff1", (c) => c.handover(old.code)), refused("CONFLICT"), "a replaced pass is dead");
  await assert.rejects(as("staff1", (c) => c.handover("CF-123")), refused("INVALID_INPUT"));
  await assert.rejects(as("staff1", (c) => c.previewHandover(old.code)), refused("CONFLICT"));
  await assert.rejects(as("ana", (c) => c.previewHandover(pass.code)), refused("FORBIDDEN"));
  for (const who of ["staff1", "staff2"] as const) {
    const shown = await as(who, (c) => c.previewHandover(pass.code));
    assert.deepEqual([shown.item, shown.keptAt, shown.email], [{ description: "Folding headphones, braided cable", category: "electronics", color: "Silver", reference: item.reference }, "Drawer 2", "ana@campus.example"]);
  }
  assert.equal((await as("staff1", (c) => c.handover(pass.code.toUpperCase().match(/.{4}/g)!.join(" ")))).itemName, "Folding headphones, braided cable");
  await assert.rejects(as("staff2", (c) => c.handover(pass.code)), refused("CONFLICT"), "a pass works once");

  const done = await as("ana", (c) => c.caseById(ana.id));
  assert.equal(done.stage, "returned"); assert.ok(done.returnedAt);
  assert.equal((await as("staff1", (c) => c.analytics())).totals?.recoveries, 1);
  assert.equal((await as("staff1", (c) => c.claims())).length, 0);
  assert.ok((await as("staff1", (c) => c.claimById(id))).timeline.some((e) => e.text === "Returned to the owner"));
  assert.equal(sent.some((x) => x.includes(pass.code) || x.includes(encodeURIComponent(proof.details))), false, "no code or proof in a URL");
});

test("mistakes can be undone: withdraw, reject and reopen, take back an approval, close", async () => {
  await as("staff1", (c) => c.registerFound({ category: "bags", description: "Canvas satchel with whale charm", color: "Green", occurredAt: now(), privateEvidence: "Initials inside the flap" }, randomUUID()));
  const report = await as("ana", (c) => c.createReport({ category: "bags", description: "Canvas satchel, whale charm", color: "Green", occurredAt: now() }, randomUUID())), id = report.id;
  const bag = { details: "Initials inside the flap", context: "Left near the lockers" }, checks = ["details_match", "context_match"] as const;
  const view = () => as("ana", (c) => c.caseById(id)), claimOf = async () => (await as("staff1", (c) => c.claims())).find((x) => x.reportId === id)!;
  const claim = async () => { const m = await as("ana", (c) => c.matches(id)); await as("ana", (c) => c.submitClaim(id, m.candidates[0].id, bag, randomUUID())); };
  assert.equal((await as("ana", (c) => c.runMatches(id))).state, "matched");
  assert.equal((await view()).canSearch, true);

  await claim();
  await assert.rejects(as("ben", (c) => c.withdraw(id)), refused("CONFLICT"));
  await as("ana", (c) => c.withdraw(id));
  let c = await view();
  assert.deepEqual([c.notice, c.stage, c.canSearch], ["withdrawn", "match", false], "the item can be claimed again");
  await assert.rejects(as("ana", (x) => x.withdraw(id)), refused("CONFLICT"));

  await claim();
  const second = await claimOf();
  await as("staff1", (x) => x.review(second.id, { action: "reject", reason: "insufficient_evidence" }));
  c = await view();
  assert.deepEqual([c.notice, c.stage, (await as("ana", (x) => x.matches(id))).state], ["rejected", "reported", "no_match"], "a judged claim can't be sent again");
  await assert.rejects(as("ana", (x) => x.reopen(second.id)), refused("FORBIDDEN"));
  await as("staff2", (x) => x.reopen(second.id));
  await assert.rejects(as("staff2", (x) => x.reopen(second.id)), refused("CONFLICT"));
  assert.equal((await view()).stage, "review");
  assert.equal((await as("staff1", (x) => x.claimById(second.id))).evidence?.details, bag.details, "the proof is still there");

  // staff1 wrote down the hidden detail, so staff1 can't also decide alone that the proof matches it.
  assert.deepEqual([(await as("staff1", (x) => x.claimById(second.id))).recordedByMe, (await as("staff2", (x) => x.claimById(second.id))).recordedByMe], [true, false]);
  await assert.rejects(as("staff1", (x) => x.review(second.id, { action: "approve", checks: [...checks] })), refused("CONFLICT"));
  await as("staff2", (x) => x.review(second.id, { action: "verify", checks: [...checks] }));
  await as("staff1", (x) => x.review(second.id, { action: "approve", checks: [...checks] }));
  const pass = await as("ana", (x) => x.createPass(id));
  await as("staff2", (x) => x.revoke(second.id));
  await assert.rejects(as("staff1", (x) => x.previewHandover(pass.code)), refused("CONFLICT"));
  await assert.rejects(as("staff1", (x) => x.handover(pass.code)), refused("CONFLICT"));
  assert.equal((await as("staff1", (x) => x.claimById(second.id))).rejectReason, "approval_revoked");
  assert.deepEqual([(await view()).notice, (await view()).stage], ["rejected", "match"]);
  const lines = (await as("staff1", (x) => x.claimById(second.id))).timeline.map((e) => e.text);
  for (const text of ["Claim reopened", "Approval taken back"]) assert.ok(lines.includes(text), text);

  await assert.rejects(as("ben", (x) => x.closeReport(id)), refused("FORBIDDEN"));
  await as("ana", (x) => x.closeReport(id));
  assert.equal((await view()).closed, true);
  await assert.rejects(as("staff2", (x) => x.reopen(second.id)), refused("CONFLICT"), "a closed report stays closed");
});

test("unchecked drop-offs come longest wait first, and one item opens however old it is", async () => {
  const first = await as("staff1", (c) => c.quickIntake({ category: "keys", receivedLocationId: DESK }, randomUUID())), later = await as("staff1", (c) => c.quickIntake({ category: "keys", receivedLocationId: DESK }, randomUUID()));
  assert.deepEqual((await as("staff1", (c) => c.deposits())).map((i) => i.id), [first.id, later.id]);
  assert.equal((await as("staff1", (c) => c.item(first.id))).reference, first.reference);
  await assert.rejects(as("staff1", (c) => c.item(A)), refused("NOT_FOUND"));
});

test("the server and the database agree on which words are specific", async () => {
  await db.exec("reset role");
  for (const text of ["wallet", "My black leather WALLET", "Black Herschel backpack, leather straps", "it's an old iPhone 15 pro", "Pair of water-bottles x2", "blue BLUE blue denim denim", "", "électrique café"]) {
    const [{ r }] = await sql<{ r: string[] }>("select cf_recovery.specific_tokens($1) as r", [text]);
    assert.deepEqual(specificWords(text).sort(), [...r].sort(), text);
  }
});

test("a save whose answer is lost is saved once, however often it is sent", async () => {
  // The server finishes the work, and the phone never hears about it.
  const lose = async (send: () => Promise<unknown>) => {
    globalThis.fetch = (async (...args: Parameters<typeof stand>) => { await stand(...args); throw new TypeError("connection lost"); }) as typeof fetch;
    try { await assert.rejects(send(), refused("NETWORK")); await assert.rejects(send(), refused("NETWORK")); } finally { globalThis.fetch = stand as typeof fetch; }
  };
  const rows = async (table: string) => { await db.exec("reset role"); return (await sql<{ n: number }>(`select count(*)::int as n from public.${table}`))[0].n; };
  const keys = Array.from({ length: 5 }, () => randomUUID());
  const tables = ["lost_reports", "found_items", "found_evidence", "claims", "claim_evidence"], start = await Promise.all(tables.map(rows));
  const thing = { category: "bottles" as const, description: "Hammered copper flask", color: "Copper", occurredAt: now() };

  const drop = () => as("staff1", (c) => c.quickIntake({ category: "bottles", receivedLocationId: DESK }, keys[0]));
  await lose(drop); assert.match((await drop()).reference, /^CF-/);
  const found = () => as("staff1", (c) => c.registerFound({ ...thing, privateEvidence: "Dent under the cap" }, keys[1]));
  await lose(found); await found();
  const report = () => as("ben", (c) => c.createReport(thing, keys[2]));
  await lose(report); const mine = await report();
  assert.equal((await report()).id, mine.id);
  const { candidates } = await as("ben", (c) => c.runMatches(mine.id));
  const claim = () => as("ben", (c) => c.submitClaim(mine.id, candidates[0].id, { details: "Dent under the cap" }, keys[3]));
  await lose(claim); await claim();
  assert.deepEqual(await Promise.all(tables.map(rows)), [start[0] + 1, start[1] + 2, start[2] + 1, start[3] + 1, start[4] + 1]);

  // Changed after a lost answer: neither a second record nor a silent loss of the change.
  await assert.rejects(as("ben", (c) => c.createReport({ ...thing, color: "Brown" }, keys[2])), (e) => refused("ALREADY_SAVED")(e) && /without your latest changes/.test((e as Error).message));
  await assert.rejects(as("staff1", (c) => c.registerFound({ ...thing, privateEvidence: "Something else" }, keys[0])), refused("ALREADY_SAVED"));
  // Two identical drop-offs are two items, and one person's key says nothing about another's.
  const next = await as("staff1", (c) => c.quickIntake({ category: "bottles", receivedLocationId: DESK }, keys[4]));
  const other = await as("staff2", (c) => c.quickIntake({ category: "bottles", receivedLocationId: DESK }, keys[4]));
  assert.equal(new Set([next.id, other.id, (await drop()).id]).size, 3);
});

test("reading and refreshing never starts a match search", async () => {
  const report = await lost("ana");
  sent.length = 0;
  await as("ana", async (c) => { await c.cases(); await c.caseById(report.id); await c.matches(report.id); });
  assert.equal(sent.some((x) => x.startsWith("POST")), false);
});

test("nothing is confirmed when the answer is wrong or missing", async () => {
  const c = liveClient(A), pass = "a".repeat(64);
  globalThis.fetch = (async () => Response.json({ data: { claim_id: "x" }, error: null })) as typeof fetch;
  await assert.rejects(c.handover(pass), refused("INTERNAL"));
  globalThis.fetch = (async () => { throw new TypeError("offline"); }) as typeof fetch;
  await assert.rejects(c.handover(pass), refused("NETWORK"));
  await assert.rejects(c.suggestions(), refused("NOT_IMPLEMENTED"));
  globalThis.fetch = stand as typeof fetch;
});
