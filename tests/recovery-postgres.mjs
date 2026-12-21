import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

const container = "campusfound-core-recovery-test";
const socket = "/recovery-test";
const institution = "11111111-1111-4111-8111-111111111111";
const otherInstitution = "22222222-2222-4222-8222-222222222222";
const student = "33333333-3333-4333-8333-333333333333";
const otherStudent = "44444444-4444-4444-8444-444444444444";
const staff = "55555555-5555-4555-8555-555555555555";
const secondStaff = "66666666-6666-4666-8666-666666666666";
const outsideStaff = "77777777-7777-4777-8777-777777777777";
const ownerDetails = "Scratch across inside corner";

function docker(args) {
  const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  return child;
}

async function capture(child, input = "") {
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  const [code] = await once(child, "close");
  return { code, output: output.trim(), errors };
}

function connection(application = "cf_recovery_test") {
  return docker(["exec", "-i", "-e", "PGAPPNAME=" + application, container, "psql", "-XqAt",
    "--set", "ON_ERROR_STOP=1", "--set", "VERBOSITY=verbose", "-h", socket, "-U", "postgres", "-d", "postgres"]);
}

function literal(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function execute(statement, user) {
  const identity = user ? "select set_config('request.jwt.claim.sub'," + literal(user) + ",false) \\gset\nset role authenticated;\n" : "";
  return identity + statement + ";\n";
}

async function sql(statement, user) {
  const result = await capture(connection(), execute(statement, user));
  assert.equal(result.code, 0, result.errors);
  return result.output;
}

async function fails(statement, user, code) {
  const result = await capture(connection(), execute(statement, user));
  assert.notEqual(result.code, 0, statement);
  assert.match(result.errors, new RegExp("\\b" + code + "\\b"));
}

function call(name, ...args) {
  return "select public." + name + "(" + args.join(",") + ")";
}

const campus = literal(institution);
const checks = "array['details_match','context_match','provenance_verified','conflict_resolved']::text[]";
const allChecks = (claim, action) => call("cf_review_claim", campus, literal(claim), literal(action), checks);
const approve = (claim) => allChecks(claim, "approve");
const submit = (report, candidate, details = ownerDetails, context = "Found near the campus reading room", provenance = "Verified purchase documentation") =>
  call("cf_submit_claim", campus, literal(report), literal(candidate), literal(details), literal(context), literal(provenance));
const redeem = (token, site = institution) => call("cf_redeem_pickup", literal(site), literal(token), "true");

async function makeItem(category, description) {
  return sql(call("cf_register_found_item", campus, literal(category), literal(description), "'green'", "null", "now()", "'Test inventory evidence'", "null"), staff);
}

async function makeReport(user, category, description) {
  const report = await sql(call("cf_create_lost_report", campus, literal(category), literal(description), "'green'", "null", "now()"), user);
  await sql(call("cf_run_rules_match", campus, literal(report)), user);
  const candidate = await sql(
    "select id from public.cf_report_candidates(" + campus + "," + literal(report) + ") where description=" + literal(description), user,
  );
  assert.match(candidate, /^[a-f0-9-]{36}$/);
  return { report, candidate };
}

async function issue(claim) {
  const value = await sql("select token from public.cf_issue_pickup(" + campus + "," + literal(claim) + ")", student);
  assert.match(value, /^[a-f0-9]{64}$/);
  return value;
}

async function race(first, second) {
  const blocker = connection("cf_recovery_test_blocker");
  let current = "";
  const ready = new Promise((resolve, reject) => {
    blocker.stdout.on("data", (chunk) => {
      current += chunk;
      if (current.includes("gate_ready")) resolve();
    });
    blocker.once("error", reject);
    blocker.once("exit", (code) => { if (code !== 0) reject(Error("Could not establish race gate")); });
  });
  const finished = once(blocker, "close");
  blocker.stdin.write("begin; select pg_advisory_xact_lock(hashtextextended(" + campus + ",812943)); select 'gate_ready';\n");
  let outcomes;
  try {
    await ready;
    outcomes = Promise.all([first, second].map(([statement, user], index) =>
      capture(connection("cf_recovery_test_racer_" + index), execute(statement, user))));
    let blocked = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const waits = await sql("select count(*) from pg_stat_activity where application_name like 'cf_recovery_test_racer_%' and wait_event = 'advisory'");
      if (waits === "2") { blocked = true; break; }
      await delay(75);
    }
    assert.ok(blocked, "both independent sessions reached the transaction lock before release");
  } finally {
    blocker.stdin.end("commit;\n");
    await finished;
  }
  return outcomes;
}

function oneWinner(outcomes) {
  assert.equal(outcomes.filter(({ code }) => code === 0).length, 1, JSON.stringify(outcomes));
  assert.match(outcomes.find(({ code }) => code !== 0).errors, /\bCF409\b/);
  return outcomes.find(({ code }) => code === 0).output;
}

test("recovery engine on isolated PostgreSQL 17", async (t) => {
  const check = await capture(docker(["inspect", "--format", "{{.HostConfig.NetworkMode}}|{{json .HostConfig.Tmpfs}}|{{json .HostConfig.PortBindings}}", container]));
  assert.equal(check.code, 0, check.errors);
  assert.match(check.output, /^none\|\{"\/recovery-test":.*\}\|\{\}$/);
  assert.equal(await sql("select current_setting('server_version_num')::int / 10000 || ':' || (to_regclass('public.claims') is null)::text"), "17:true");

  await sql("create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;"
    + "create table auth.users(id uuid primary key);"
    + "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;"
    + "grant usage on schema auth, public to authenticated, anon;"
    + "create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[])");
  for (const name of ["20261220183702_campusfound_foundation", "20261220183703_rules_matching", "20261221072112_core_recovery_engine"]) {
    const result = await capture(connection(), await readFile("supabase/migrations/" + name + ".sql", "utf8"));
    assert.equal(result.code, 0, result.errors);
  }
  await sql(
    "insert into auth.users values " + [student, otherStudent, staff, secondStaff, outsideStaff].map((id) => "(" + literal(id) + ")").join(",")
    + "; insert into public.institutions(id,name) values (" + campus + ",'A'),(" + literal(otherInstitution) + ",'B'); "
    + "insert into public.memberships(institution_id,user_id,role) values "
    + [[institution,student,"student"],[institution,otherStudent,"student"],[institution,staff,"staff"],
      [institution,secondStaff,"staff"],[otherInstitution,outsideStaff,"staff"]]
      .map((values) => "(" + values.map(literal).join(",") + ")").join(","),
  );

  let item;
  let primary;
  let competing;
  let winner;
  let token;

  await t.test("simultaneous competing submissions coexist, duplicates cannot create a second claim", async () => {
    const label = "Unique green reading bottle";
    item = await makeItem("bottles", label);
    const a = await makeReport(student, "bottles", label);
    const b = await makeReport(otherStudent, "bottles", label);
    primary = a;
    const outcomes = await race([submit(a.report, a.candidate), student],
      [submit(b.report, b.candidate, "Transparent base and double seam"), otherStudent]);
    for (const result of outcomes) assert.equal(result.code, 0, result.errors);
    primary.id = outcomes[0].output;
    competing = { ...b, id: outcomes[1].output };
    await fails(submit(a.report, a.candidate), student, "CF409");
    assert.equal(await sql("select count(*) from public.claims where status='submitted'"), "2");
  });

  await t.test("private evidence, direct mutation and cross-institution actions are denied", async () => {
    const detail = call("cf_claim_staff_detail", campus, literal(primary.id));
    await fails(detail, student, "42501");
    await fails(detail, outsideStaff, "42501");
    await fails("select evidence from public.claim_evidence", student, "42501");
    await fails("select token_digest from public.handover_authorizations", staff, "42501");
    await fails("select found_item_id from public.claims", student, "42501");
    await fails("update public.claims set status='approved'", staff, "42501");
    await fails(approve(primary.id), student, "42501");
    const payload = JSON.parse(await sql(detail, staff));
    assert.equal(payload.evidence.details, ownerDetails);
    assert.deepEqual(payload.flags, ["competing_claim"]);
    assert.deepEqual(payload.custody.map(({kind}) => kind).sort(), ["claim_submitted","found_registered","lost_reported"]);
    assert.equal(await sql("select count(id) from public.claims", outsideStaff), "0");
    assert.equal(await sql("select count(id) from public.claims", student), "1");
  });

  await t.test("two approval attempts produce exactly one reservation and reject the other", async () => {
    await fails(call("cf_review_claim", campus, literal(primary.id), "'approve'", "array['details_match']"), staff, "CF409");
    const outcomes = await race([approve(primary.id), staff], [approve(competing.id), secondStaff]);
    assert.equal(oneWinner(outcomes), "approved");
    winner = outcomes[0].code === 0 ? { ...primary, owner: student } : { ...competing, owner: otherStudent };
    assert.equal(await sql("select string_agg(status::text,',' order by status::text) from public.claims"), "approved,rejected");
    assert.equal(await sql("select status from public.found_items where id=" + literal(item)), "reserved");
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(winner.report)), "claim_pending");
    const losing = winner.owner === student ? competing : primary;
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(losing.report)), "open");
  });

  await t.test("QR rotation, expiry, identity confirmation and scoped access", async () => {
    const issue = "select token from public.cf_issue_pickup(" + campus + "," + literal(winner.id) + ")";
    const old = await sql(issue, winner.owner);
    const expired = await sql(issue, winner.owner);
    assert.notEqual(old, expired);
    await fails(redeem(old), staff, "CF409");
    await sql("update public.handover_authorizations set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where token_digest=encode(sha256(convert_to(" + literal(expired) + ",'UTF8')),'hex')");
    await fails(redeem(expired), staff, "CF409");
    token = await sql(issue, winner.owner);
    await fails(redeem(token), outsideStaff, "42501");
    await fails(redeem(token, otherInstitution), outsideStaff, "CF409");
    await fails(redeem(token), winner.owner, "42501");
    const ownerMembership = " where institution_id=" + campus + " and user_id=" + literal(winner.owner);
    await sql("update public.memberships set role='staff'" + ownerMembership);
    try {
      await fails(redeem(token), winner.owner, "42501");
    } finally {
      await sql("update public.memberships set role='student'" + ownerMembership);
    }
    await fails(call("cf_redeem_pickup", campus, literal(token), "false"), staff, "22023");
    await fails(call("cf_close_report", campus, literal(winner.report)), winner.owner, "CF409");
  });

  await t.test("an audit write failure rolls back redemption before a receipt can be returned", async () => {
    await sql("create function public.test_fail_recovery_audit() returns trigger language plpgsql as $$ "
      + "begin raise exception 'Synthetic audit failure'; end $$; "
      + "create trigger test_fail_recovery_audit before insert on public.case_events "
      + "for each row when (new.event_kind = 'returned') execute function public.test_fail_recovery_audit()");
    try {
      await fails(redeem(token), staff, "P0001");
      assert.equal(await sql("select status from public.claims where id=" + literal(winner.id)), "approved");
      assert.equal(await sql("select status from public.found_items where id=" + literal(item)), "reserved");
      assert.equal(await sql("select status from public.lost_reports where id=" + literal(winner.report)), "claim_pending");
      assert.equal(await sql("select count(*) from public.handover_authorizations where consumed_at is not null"), "0");
      assert.equal(await sql("select count(*) from public.case_events where event_kind='returned'"), "0");
    } finally {
      await sql("drop trigger test_fail_recovery_audit on public.case_events; drop function public.test_fail_recovery_audit()");
    }
  });

  await t.test("concurrent QR redemption commits one handover and a replay cannot confirm recovery", async () => {
    const outcomes = await race([redeem(token), staff], [redeem(token), secondStaff]);
    assert.ok(oneWinner(outcomes).includes(winner.id));
    await fails(redeem(token), staff, "CF409");
    assert.equal(await sql("select status from public.claims where id=" + literal(winner.id)), "returned");
    assert.equal(await sql("select status from public.found_items where id=" + literal(item)), "returned");
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(winner.report)), "resolved");
    assert.equal(await sql("select count(*) from public.case_events where event_kind='returned'"), "1");
    assert.equal(await sql("select count(*) from public.handover_authorizations where consumed_at is not null"), "1");
    await fails(call("cf_cancel_claim", campus, literal(winner.id), "'revoke'"), staff, "CF409");
    await fails("delete from public.case_events", undefined, "42501");
    await fails("truncate public.verification_events", undefined, "42501");
    const analytics = JSON.parse(await sql(call("cf_recovery_analytics", campus), staff));
    assert.equal(analytics.recoveries, 1);
    assert.equal(analytics.awaitingPickup, 0);
    assert.ok(analytics.medianRecoverySeconds >= 0);
    await fails(call("cf_recovery_analytics", campus), student, "42501");
  });

  await t.test("AI candidates cannot bypass evidence, independent high-risk review or approval revocation", async () => {
    const label = "Wallet with distinctive synthetic lettering";
    const itemId = await makeItem("wallets", label);
    const first = await makeReport(student, "wallets", label);
    const second = await makeReport(otherStudent, "wallets", label);
    await sql("update public.match_candidates set method='multimodal',score=1 where id=" + literal(first.candidate));
    await fails(submit(first.report, first.candidate, ownerDetails, "Near the reading room", ""), student, "23514");
    await fails(call("cf_submit_claim", campus, literal(first.report), literal(first.candidate), literal(ownerDetails)), student, "22023");
    const claim = await sql(submit(first.report, first.candidate), student);
    await fails(approve(claim), staff, "CF409");
    assert.equal(await sql(allChecks(claim, "verify"), staff), "submitted");
    await fails(approve(claim), staff, "CF409");
    const secondClaim = await sql(submit(second.report, second.candidate, "scratch  across inside corner"), otherStudent);
    const info = JSON.parse(await sql(call("cf_claim_staff_detail", campus, literal(claim)), secondStaff));
    assert.deepEqual(info.flags, ["competing_claim", "duplicate_evidence"]);
    await fails(approve(claim), secondStaff, "CF409");
    assert.equal(await sql(allChecks(claim, "verify"), staff), "submitted");
    assert.equal(await sql(approve(claim), secondStaff), "approved");
    const issued = await issue(claim);
    assert.equal(await sql(call("cf_cancel_claim", campus, literal(claim), "'revoke'"), staff), "rejected");
    await fails(redeem(issued), staff, "CF409");
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "available");
    assert.equal(await sql("select status from public.claims where id=" + literal(secondClaim)), "rejected");
    assert.equal(await sql(call("cf_close_report", campus, literal(first.report)), student), "closed");
  });

  await t.test("medium risk needs context, withdrawal reopens the report and forbids stale approval", async () => {
    const label = "Canvas backpack with local festival patch";
    await makeItem("bags", label);
    const bag = await makeReport(student, "bags", label);
    await fails(call("cf_submit_claim", campus, literal(bag.report), literal(bag.candidate), literal(ownerDetails)), student, "22023");
    const claim = await sql(submit(bag.report, bag.candidate), student);
    assert.equal(await sql(call("cf_cancel_claim", campus, literal(claim), "'withdraw'"), student), "withdrawn");
    await fails(approve(claim), staff, "CF409");
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(bag.report)), "open");
    await fails(submit(bag.report, bag.candidate), student, "CF409");
  });
});
