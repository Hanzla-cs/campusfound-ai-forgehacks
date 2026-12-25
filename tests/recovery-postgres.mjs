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
const thirdStudent = "88888888-8888-4888-8888-888888888888";
const desk = "99999999-9999-4999-8999-999999999999";
const classroom = "99999999-9999-4999-8999-999999999998";
const otherDesk = "99999999-9999-4999-8999-999999999997";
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

/** Everything a migration can change here: functions with their code and grants, tables, columns, constraints, indexes and policies. */
const shape = () => sql(`select md5(string_agg(x, E'\\n' order by x)) from (
  select pg_get_functiondef(p.oid) || (select coalesce(string_agg(a::text, ',' order by a::text), '') from unnest(p.proacl) a) x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'cf_recovery')
  union all select c.oid::regclass || c.relkind::text || c.relrowsecurity || (select coalesce(string_agg(a::text, ',' order by a::text), '') from unnest(c.relacl) a)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'cf_recovery')
  union all select a.attrelid::regclass || a.attname || format_type(a.atttypid, a.atttypmod) || a.attnotnull
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'cf_recovery') and a.attnum > 0 and not a.attisdropped
  union all select conrelid::regclass || conname || pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where n.nspname in ('public', 'cf_recovery')
  union all select pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'cf_recovery')
  union all select p::text from pg_policies p) s`);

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

// For operations serialized by a row lock rather than the campus lock.
const race2 = (...clients) => Promise.all(clients.map(([statement, user]) => capture(connection(), execute(statement, user))));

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
    + "create table auth.users(id uuid primary key, email varchar(255));"
    + "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;"
    + "grant usage on schema auth, public to authenticated, anon;"
    + "create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);"
    + "create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security;"
    + "grant usage on schema storage to authenticated; grant select,insert on storage.objects to authenticated;"
    // Hosted Supabase grants new public functions to every API role by default, so mirror that here.
    + "grant usage on schema public to service_role;"
    + "alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;"
    + "alter default privileges in schema public grant all on tables to anon,authenticated,service_role");
  const run = async (path) => { const result = await capture(connection(), await readFile("supabase/" + path + ".sql", "utf8")); assert.equal(result.code, 0, path + result.errors); };
  for (const name of ["20261220183702_campusfound_foundation", "20261220183703_rules_matching", "20261221072112_core_recovery_engine", "20261221210000_recovery_hardening_and_dropoff", "20261223180027_recovery_corrections"]) await run("migrations/" + name);
  // The state before this release, then its six migrations forward, back and forward again. test-database has the first four. The last two wait in supabase/pending.
  const release = ["20261224072429_wider_ai_search", "20261224072544_retry_safe_saves", "20261224072631_recorder_cannot_approve_alone", "20261225003356_mentor_corrections", "20261226000000_contested_claims_need_two", "20261224080000_require_request_key"];
  const forward = (name) => run((release.indexOf(name) > 3 ? "pending/" : "migrations/") + name);
  const shapes = [await shape()];
  for (const name of release) { await forward(name); shapes.push(await shape()); }
  assert.equal(new Set(shapes).size, release.length + 1, "each migration changes something the comparison can see");
  for (let n = release.length; n-- > 0;) { await run("rollback/" + release[n]); assert.equal(await shape(), shapes[n], "rollback of " + release[n]); }
  for (const name of release) await forward(name);
  assert.equal(await shape(), shapes.at(-1));
  // The last one waits until the new app is live. Until its own test, everything runs as during the changeover.
  await run("rollback/" + release.at(-1));
  await sql(
    "insert into auth.users(id) values " + [student, otherStudent, thirdStudent, staff, secondStaff, outsideStaff].map((id) => "(" + literal(id) + ")").join(",")
    + "; insert into public.institutions(id,name) values (" + campus + ",'A'),(" + literal(otherInstitution) + ",'B'); "
    + "insert into public.memberships(institution_id,user_id,role) values "
    + [[institution,student,"student"],[institution,otherStudent,"student"],[institution,thirdStudent,"student"],[institution,staff,"staff"],
      [institution,secondStaff,"staff"],[otherInstitution,outsideStaff,"staff"]]
      .map((values) => "(" + values.map(literal).join(",") + ")").join(",")
    + "; insert into public.campus_locations(id,institution_id,name,is_dropoff) values (" + literal(desk) + "," + campus + ",'Library desk',true),("
    + literal(classroom) + "," + campus + ",'Classroom',false),(" + literal(otherDesk) + "," + literal(otherInstitution) + ",'Other desk',true)",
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
    for (const user of [student, staff, outsideStaff]) await fails("select identifying_detail from public.found_evidence", user, "42501");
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
    // Each claim has a colleague's check, so either approval is allowed on its own.
    await sql(allChecks(primary.id, "verify"), secondStaff);
    await sql(allChecks(competing.id, "verify"), staff);
    const outcomes = await race([approve(primary.id), staff], [approve(competing.id), secondStaff]);
    assert.equal(oneWinner(outcomes), "approved");
    winner = outcomes[0].code === 0 ? { ...primary, owner: student } : { ...competing, owner: otherStudent };
    assert.equal(await sql("select string_agg(status::text,',' order by status::text) from public.claims"), "approved,rejected");
    await fails(approve(winner.id), secondStaff, "CF409");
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
    assert.equal(await sql("select status from public.claims where id=" + literal(secondClaim)), "submitted", "the claim closed by this approval is in the queue again");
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
    assert.match(await sql(submit(bag.report, bag.candidate), student), /^[a-f0-9-]{36}$/, "a claim taken back can be sent again");
    await fails(submit(bag.report, bag.candidate), student, "CF409");
  });

  const count = (table) => sql("select count(*) from public." + table);
  const match = (report, user) => sql(call("cf_run_rules_match", campus, literal(report)), user);
  const report = (user, category, description, color = "null") =>
    sql(call("cf_create_lost_report", campus, literal(category), literal(description), color, "null", "now()"), user);

  // The daily limits are tested elsewhere.
  const newDay = () => sql("update public.claims set created_at=created_at-interval '2 days'; update public.lost_reports set created_at=created_at-interval '2 days'");

  await t.test("vague reports cannot list other people's items, specific ones still match", async () => {
    await makeItem("wallets", "Bifold leather wallet with coin sleeve");
    for (const probe of ["wallet", "lost my green wallet", "wallet item thing", "leather wallet"]) {
      const color = probe === "wallet" ? "'green'" : "null"; // Matching color with no usable words at all.
      assert.equal(await match(await report(thirdStudent, "wallets", probe, color), thirdStudent), "0", probe);
    }
    assert.equal(await match(await report(thirdStudent, "wallets", "leather wallet, bifold style"), thirdStudent), "1");
  });

  await t.test("two staff approving the same claim at once create one approval", async () => {
    const label = "Steel flask with mountain decal";
    await makeItem("bottles", label);
    const target = await makeReport(thirdStudent, "bottles", label);
    const claim = await sql(submit(target.report, target.candidate), thirdStudent);
    assert.equal(oneWinner(await race([approve(claim), staff], [approve(claim), secondStaff])), "approved");
    assert.equal(await sql("select count(*) from public.case_events where event_kind='claim_approved' and entity_id=" + literal(claim)), "1");
  });

  await t.test("a new rival voids earlier attestations, and revocation puts the bypassed rival back in the queue", async () => {
    const label = "Graphite tablet folio sleeve";
    const itemId = await makeItem("electronics", label);
    const first = await makeReport(student, "electronics", label);
    const second = await makeReport(otherStudent, "electronics", label);
    const third = await makeReport(thirdStudent, "electronics", label);
    const claim = await sql(submit(first.report, first.candidate, "Engraving on the corner"), student);
    const rival = await sql(submit(second.report, second.candidate, "Different detail entirely"), otherStudent);
    await sql(allChecks(claim, "verify"), staff);
    await sql(call("cf_review_claim", campus, literal(rival), "'reject'", "'{}'", "'evidence_mismatch'"), staff);
    const newcomer = await sql(submit(third.report, third.candidate, "Third account of the item"), thirdStudent);
    await fails(approve(claim), secondStaff, "CF409");
    await sql(allChecks(claim, "verify"), staff);
    assert.equal(await sql(approve(claim), secondStaff), "approved");
    assert.equal(await sql("select status from public.claims where id=" + literal(newcomer)), "rejected");
    assert.equal(await sql(call("cf_cancel_claim", campus, literal(claim), "'revoke'"), staff), "rejected");
    // A claim whose proof was judged stays closed. The ones whose proof wasn't refused may be sent again.
    await fails(submit(second.report, second.candidate), otherStudent, "CF409");
    const seen = (target, user) => sql("select count(*) from public.cf_report_candidates(" + campus + "," + literal(target) + ")", user);
    assert.deepEqual([await seen(second.report, otherStudent), await seen(second.report, staff), await seen(first.report, student)], ["0", "1", "1"]);
    await newDay();
    assert.match(await sql(submit(first.report, first.candidate), student), /^[a-f0-9-]{36}$/);
    assert.equal(await sql("select status from public.claims where id=" + literal(newcomer)), "submitted", "the bypassed claim came back by itself");
    await fails(submit(third.report, third.candidate), thirdStudent, "CF409");
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "available");
  });

  const reopen = (claim, site = institution) => call("cf_reopen_claim", literal(site), literal(claim));
  const reject = (claim, reason = "evidence_mismatch") => call("cf_review_claim", campus, literal(claim), "'reject'", "'{}'", literal(reason));

  await t.test("reopening a rejected claim starts every check again and never goes around a newer state", async () => {
    await newDay();
    const label = "Aluminium camera with cracked viewfinder";
    const itemId = await makeItem("electronics", label);
    const mine = await makeReport(student, "electronics", label);
    const other = await makeReport(otherStudent, "electronics", label);
    const claim = await sql(submit(mine.report, mine.candidate, "Engraved initials under the strap"), student);
    await fails(reopen(claim), staff, "CF409");
    await sql(allChecks(claim, "verify"), staff);
    await sql(reject(claim), staff);
    for (const user of [student, outsideStaff]) await fails(reopen(claim), user, "42501");
    await fails(reopen(claim, otherInstitution), outsideStaff, "42501");
    assert.equal(oneWinner(await race([reopen(claim), staff], [reopen(claim), secondStaff])), "submitted");
    assert.equal(await sql("select status || ':' || coalesce(decision_by::text,'none') from public.claims where id=" + literal(claim)), "submitted:none");
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(mine.report)), "claim_pending");
    await fails(approve(claim), secondStaff, "CF409");
    await sql(allChecks(claim, "verify"), staff);

    // Reopening a rival makes the first check of this claim out of date too.
    const rival = await sql(submit(other.report, other.candidate, "A dent on the lens ring"), otherStudent);
    await sql(allChecks(claim, "verify"), staff);
    await sql(reject(rival), secondStaff);
    await sql(reopen(rival), secondStaff);
    await fails(approve(claim), secondStaff, "CF409");
    await sql(allChecks(claim, "verify"), staff);
    assert.equal(await sql(approve(claim), secondStaff), "approved");
    await fails(reopen(rival), staff, "CF409");
    await sql(call("cf_cancel_claim", campus, literal(claim), "'revoke'"), staff);
    // One of two staff reopening while the student sends a new claim: never both.
    const outcomes = await race([reopen(claim), staff], [submit(mine.report, mine.candidate, "Engraved initials under the strap"), student]);
    oneWinner(outcomes);
    assert.equal(await sql("select count(*) from public.claims where status='submitted' and found_item_id=" + literal(itemId) + " and claimant_id=" + literal(student)), "1");
    const active = await sql("select id from public.claims where status='submitted' and found_item_id=" + literal(itemId) + " and claimant_id=" + literal(student));
    await sql(reject(active), staff);
    await sql(call("cf_close_report", campus, literal(mine.report)), student);
    await fails(reopen(active), staff, "CF409");
  });

  await t.test("a handover preview names the item and the account, uses nothing up and dies with the pass", async () => {
    const label = "Ceramic flask with cork lid";
    const itemId = await makeItem("bottles", label);
    const target = await makeReport(student, "bottles", label);
    await sql("update auth.users set email='ana@example.test' where id=" + literal(student));
    const claim = await sql(submit(target.report, target.candidate, "Chipped base near the seam"), student);
    await sql(approve(claim), staff);
    const pass = await issue(claim);
    const preview = (token, site = institution) => "select row_to_json(p) from public.cf_pickup_preview(" + literal(site) + "," + literal(token) + ") p";
    for (const user of [staff, secondStaff, staff]) {
      const shown = JSON.parse(await sql(preview(pass), user));
      assert.deepEqual([shown.claim_id, shown.item_description, shown.item_category, shown.claimant_email], [claim, label, "bottles", "ana@example.test"]);
    }
    await fails(preview(pass), student, "42501");
    await fails(preview(pass), outsideStaff, "42501");
    await fails(preview(pass, otherInstitution), outsideStaff, "CF409");
    await fails(preview("a".repeat(64)), staff, "CF409");
    await fails(preview("nonsense"), staff, "22023");
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "reserved");
    const next = await issue(claim);
    await fails(preview(pass), staff, "CF409");
    assert.ok((await sql(redeem(next), staff)).includes(claim));
    await fails(preview(next), staff, "CF409");
  });

  await t.test("nobody but a signed-in account can call the new functions", async () => {
    for (const [role, statement] of ["anon", "service_role"].flatMap((r) => [[r, reopen(primary.id)], [r, "select * from public.cf_pickup_preview(" + campus + "," + literal("a".repeat(64)) + ")"]])) {
      await fails("set role " + role + ";" + statement, undefined, "42501");
    }
    await fails("select cf_recovery.may_claim_again(c) from public.claims c", student, "42501");
  });

  await t.test("an audit write failure rolls back approval and deposit verification", async () => {
    const label = "Canvas pencil roll with leather tie";
    const itemId = await makeItem("stationery", label);
    const target = await makeReport(otherStudent, "stationery", label);
    const claim = await sql(submit(target.report, target.candidate), otherStudent);
    const deposit = await sql(call("cf_quick_intake", campus, "'bottles'", literal(desk), "true"), staff);
    await sql("create function public.test_fail_audit() returns trigger language plpgsql as $$ begin raise exception 'Synthetic audit failure'; end $$; "
      + "create trigger test_fail_audit before insert on public.case_events for each row execute function public.test_fail_audit()");
    try {
      await fails(approve(claim), staff, "P0001");
      await fails(call("cf_verify_deposit", campus, literal(deposit), "'Steel flask'", "'Dent near base'", "'Shelf A'"), staff, "P0001");
      const deposits = await count("found_items");
      await fails(call("cf_quick_intake", campus, "'bottles'", literal(desk), "true"), staff, "P0001");
      assert.equal(await count("found_items"), deposits);
    } finally {
      await sql("drop trigger test_fail_audit on public.case_events; drop function public.test_fail_audit()");
    }
    assert.equal(await sql("select status from public.claims where id=" + literal(claim)), "submitted");
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "available");
    assert.equal(await sql("select status from public.found_items where id=" + literal(deposit)), "unverified");
    assert.equal(await sql("select count(*) from public.found_evidence where item_id=" + literal(deposit)), "0");
  });

  await t.test("drop-offs need staff, custody and an authorized desk, and stay locked until verified", async () => {
    const quick = (location, custody = "true", site = institution) =>
      call("cf_quick_intake", literal(site), "'bags'", literal(location), custody, "'red'", "'Nylon satchel with whale charm'");
    await fails(quick(desk), student, "42501");
    await fails(quick(desk), outsideStaff, "42501");
    await fails(quick(desk, "false"), staff, "22023");
    await fails(quick(classroom), staff, "22023");
    await fails(quick(otherDesk), staff, "22023");
    const deposit = await sql(quick(desk), staff);
    const row = JSON.parse(await sql("select row_to_json(f) from public.found_items f where id=" + literal(deposit)));
    assert.match(row.reference, /^CF-[0-9A-F]{10}$/);
    assert.equal(row.status, "unverified");
    assert.equal(row.received_location_id, desk);
    assert.ok(Math.abs(Date.now() - Date.parse(row.received_at)) < 60_000);

    const lost = await report(thirdStudent, "bags", "Nylon satchel with whale charm", "'red'");
    assert.equal(await match(lost, thirdStudent), "0");
    // Even a candidate, claim and approval forged by the database owner cannot release it.
    await sql("insert into public.match_candidates(institution_id,report_id,found_item_id,rank,score,method,version,reasons) values ("
      + [campus, literal(lost), literal(deposit), "1", "1", "'multimodal'", "'forged'", "'[]'"].join(",") + ")");
    const forged = await sql("select id from public.match_candidates where report_id=" + literal(lost));
    await fails(submit(lost, forged), thirdStudent, "CF409");
    const claim = await sql("insert into public.claims(institution_id,report_id,found_item_id,candidate_id,claimant_id,risk) values ("
      + [campus, literal(lost), literal(deposit), literal(forged), literal(thirdStudent), "'medium'"].join(",") + ") returning id");
    await sql("insert into public.claim_evidence values (" + [campus, literal(claim), "'Whale charm initials'", "'Left near the lockers'", "null"].join(",") + ")");
    await fails(approve(claim), staff, "CF409");
    await sql("delete from public.claim_evidence where claim_id=" + literal(claim) + "; delete from public.claims where id=" + literal(claim));

    const verify = call("cf_verify_deposit", campus, literal(deposit), "'Nylon satchel with whale charm'", "'Initials inside flap'", "'Shelf B'");
    await fails(verify, student, "42501");
    await fails(verify, outsideStaff, "42501");
    await fails(call("cf_verify_deposit", literal(otherInstitution), literal(deposit), "'Nylon satchel'", "'Initials'", "'Shelf B'"), outsideStaff, "42501");
    await fails(call("cf_verify_deposit", campus, literal(deposit), "'Nylon satchel'", "'Initials'", "' '"), staff, "22023");
    assert.equal(oneWinner(await race2([verify, staff], [verify, secondStaff])), "available");
    assert.equal(await match(lost, thirdStudent), "1");
    assert.equal(await sql("select string_agg(event_kind,',' order by created_at) from public.case_events where entity_id=" + literal(deposit)), "deposit_received,deposit_verified");
  });

  await t.test("item photos are limited to staff of the item's institution", async () => {
    const itemId = await sql("select id from public.found_items where institution_id=" + campus + " limit 1");
    const path = [institution, itemId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg"].join("/");
    const store = (name) => "insert into storage.objects(bucket_id,name) values ('campusfound-items'," + literal(name) + ")";
    const attach = (name) => call("cf_attach_item_image", campus, literal(itemId), literal(name));
    await fails(store(path), student, "42501");
    await fails(store(path), outsideStaff, "42501");
    await fails(store("elsewhere/" + itemId + "/x.jpg"), staff, "42501");
    await fails(attach(path), staff, "22023");
    await sql(store(path), staff);
    await fails(attach(path), student, "42501");
    await fails(attach("../" + path), staff, "22023");
    assert.match(await sql(attach(path), staff), /^[a-f0-9-]{36}$/);
    assert.equal(await sql("select count(*) from storage.objects", student), "0");
    assert.equal(await sql("select count(*) from public.item_images", student), "0");
    assert.equal(await sql("select count(*) from public.item_images", outsideStaff), "0");
    assert.equal(await sql("select count(*) from public.item_images", staff), "1");
  });

  await t.test("AI suggestions are server-only, re-checked, and change nothing but candidates", async () => {
    const service = async (statement) => sql("set role service_role;" + statement);
    const refused = async (statement) => fails("set role service_role;" + statement, undefined, "22023");
    const label = "Matte headset with braided cable";
    const itemId = await makeItem("electronics", label);
    const bottle = await makeItem("bottles", "Clear flask with loop cap");
    const deposit = await sql(call("cf_quick_intake", campus, "'electronics'", literal(desk), "true"), staff);
    const lost = await report(otherStudent, "electronics", label);
    const vague = await report(otherStudent, "electronics", "headset");
    const context = (id, owner = otherStudent) => call("cf_ai_match_context", campus, literal(id), literal(owner));
    const store = (candidates, id = lost) => call("cf_store_ai_matches", campus, literal(id), literal(otherStudent), "'multimodal'", "'test-model'",
      literal(JSON.stringify(candidates)) + "::jsonb");
    const suggestion = (id, score = 1) => ({ found_item_id: id, score, reasons: ["Similar photo"] });

    for (const user of [student, staff]) {
      await fails(context(lost), user, "42501");
      await fails(store([suggestion(itemId)]), user, "42501");
    }
    const payload = await service(context(lost));
    assert.ok(payload.includes(itemId));
    for (const secret of [deposit, bottle, "Test inventory evidence", staff, otherStudent, "custody"]) assert.ok(!payload.includes(secret), secret);
    assert.deepEqual(JSON.parse(await service(context(vague))).items, []);
    await refused(store([suggestion(itemId)], vague));
    await fails("set role service_role;" + context(lost, student), undefined, "42501");

    const before = await sql("select md5(string_agg(status::text,',' order by id)) from public.found_items") + await count("claims") + await count("handover_authorizations");
    for (const bad of [[suggestion(bottle)], [suggestion(deposit)], [suggestion(staff)], [suggestion(itemId), suggestion(bottle)],
      Array(4).fill(suggestion(itemId)), [{ ...suggestion(itemId), reasons: [] }]]) await refused(store(bad));
    assert.equal(await sql("select count(*) from public.match_candidates where report_id=" + literal(lost)), "0");
    assert.equal(await service(store([{ ...suggestion(itemId), status: "approved", approval: true }])), "1");
    assert.equal(await sql("select md5(string_agg(status::text,',' order by id)) from public.found_items") + await count("claims") + await count("handover_authorizations"), before);
    assert.equal(await sql("select status from public.lost_reports where id=" + literal(lost)), "open");
    // Contradictory photo and description: the engine must answer no_match, which clears old suggestions.
    assert.equal(await service(store([])), "0");
    assert.equal(await sql("select count(*) from public.cf_report_candidates(" + campus + "," + literal(lost) + ")", otherStudent), "0");
  });

  await t.test("the AI search reaches past the 50 closest items, and words count before time", async () => {
    const service = async (statement) => sql("set role service_role;" + statement);
    const lost = await report(thirdStudent, "clothing", "Tartan scarf with fringed hem");
    const add = (count, description, days) => sql("insert into public.found_items(institution_id,registered_by,category,description,occurred_at) select "
      + campus + "," + literal(staff) + ",'clothing'," + description + ",now()+interval '" + days + " days' from generate_series(1," + count + ") n returning id");
    await add(60, "'Plain knit jumper number '||n", 0);
    const twin = await add(1, "'Tartan scarf, fringed hem'", 40), reworded = await add(1, "'Checked neck wrap with tassels'", 30);
    const ids = async (...limit) => JSON.parse(await service(call("cf_ai_match_context", campus, literal(lost), literal(thirdStudent), ...limit))).items.map(({ id }) => id);
    const old = await ids();
    assert.equal(old.length, 50, "the release before this one gets what it can handle");
    assert.equal(old[0], twin);
    assert.ok(!old.includes(reworded));
    const wide = await ids("192");
    assert.equal(wide.length, 62); assert.equal(wide[0], twin); assert.ok(wide.includes(reworded));
    await add(200, "'Wool mitten number '||n", 1);
    const capped = await ids("192");
    assert.equal(capped.length, 192); assert.equal(capped[0], twin);
    for (const bad of ["0", "193", "null"]) await fails("set role service_role;" + call("cf_ai_match_context", campus, literal(lost), literal(thirdStudent), bad), undefined, "22023");
    for (const user of [thirdStudent, staff]) await fails(call("cf_ai_match_context", campus, literal(lost), literal(thirdStudent), "192"), user, "42501");
  });

  await t.test("whoever recorded a bag or coat can't approve its claim alone", async () => {
    await newDay();
    const claimFor = async (category, label, user = student) => {
      const target = await makeReport(user, category, label);
      return sql(submit(target.report, target.candidate), user);
    };
    const status = (claim) => sql("select status from public.claims where id=" + literal(claim));

    // staff records every item made by makeItem.
    await makeItem("bags", "Corduroy tote with walnut toggles");
    const bag = await claimFor("bags", "Corduroy tote with walnut toggles");
    await fails(approve(bag), staff, "CF409");
    await sql(allChecks(bag, "verify"), staff);
    await fails(approve(bag), staff, "CF409");
    assert.equal(await status(bag), "submitted");
    assert.equal(await sql(approve(bag), secondStaff), "approved");

    await makeItem("clothing", "Velvet blazer with brass clasp");
    const coat = await claimFor("clothing", "Velvet blazer with brass clasp");
    await sql(allChecks(coat, "verify"), secondStaff);
    // A check by someone whose access has ended doesn't count.
    const membership = " where institution_id=" + campus + " and user_id=" + literal(secondStaff);
    await sql("update public.memberships set active=false" + membership);
    try { await fails(approve(coat), staff, "CF409"); } finally { await sql("update public.memberships set active=true" + membership); }
    assert.equal(await sql(approve(coat), staff), "approved");

    // For a drop-off it is whoever checked it in, not whoever took it over the counter.
    const label = "Seersucker poncho with toucan patch";
    const deposit = await sql(call("cf_quick_intake", campus, "'clothing'", literal(desk), "true", "'green'"), staff);
    await sql(call("cf_verify_deposit", campus, literal(deposit), literal(label), "'Ticket stub in pocket'", "'Shelf C'"), secondStaff);
    const poncho = await claimFor("clothing", label);
    await fails(approve(poncho), secondStaff, "CF409");
    assert.equal(await sql(approve(poncho), staff), "approved");

    // Recorder and colleague press approve together: only the colleague can win.
    await makeItem("bags", "Burlap rucksack with pewter buckle");
    const both = await claimFor("bags", "Burlap rucksack with pewter buckle", otherStudent);
    const outcomes = await race([approve(both), staff], [approve(both), secondStaff]);
    assert.equal(oneWinner(outcomes), "approved");
    assert.equal(await sql("select decision_by from public.claims where id=" + literal(both)), secondStaff);

    // Low risk still takes one person, and high risk still takes two.
    await makeItem("stationery", "Marbled journal with ribbon marker");
    assert.equal(await sql(approve(await claimFor("stationery", "Marbled journal with ribbon marker")), staff), "approved");
    await makeItem("electronics", "Handheld console with purple shell");
    const console_ = await claimFor("electronics", "Handheld console with purple shell", otherStudent);
    await fails(approve(console_), secondStaff, "CF409");
    await sql(allChecks(console_, "verify"), staff);
    assert.equal(await sql(approve(console_), secondStaff), "approved");
    await fails("select cf_recovery.recorded_by(c, c.claimant_id) from public.claims c", staff, "42501");
  });

  const contested = async (category, label) => {
    await newDay();
    const itemId = await makeItem(category, label);
    const wrong = await makeReport(otherStudent, category, label), right = await makeReport(student, category, label);
    return { itemId, wrong: { ...wrong, id: await sql(submit(wrong.report, wrong.candidate, "A green dinosaur sticker inside the front pocket"), otherStudent) },
      right: { ...right, id: await sql(submit(right.report, right.candidate, "Small yellow star sticker inside the front pocket"), student) } };
  };
  const state = (claim) => sql("select c.status || ':' || r.status || ':' || f.status from public.claims c join public.lost_reports r on r.id=c.report_id "
    + "join public.found_items f on f.id=c.found_item_id where c.id=" + literal(claim));
  const reasons = (claim) => sql("select string_agg(reason_code || '@' || case actor_id when " + literal(staff) + " then '1' else '2' end, ' ' order by created_at) "
    + "from public.verification_events where claim_id=" + literal(claim));

  await t.test("incident of 25 December: one person can't approve the wrong rival, whatever they do to the other claim", async () => {
    const { wrong, right } = await contested("bags", "Black knapsack with brown leather straps");
    await sql(allChecks(right.id, "verify"), staff);
    await fails(approve(wrong.id), secondStaff, "CF409");
    assert.deepEqual([await state(wrong.id), await state(right.id)], ["submitted:claim_pending:available", "submitted:claim_pending:available"]);
    // Rejecting the rival first is no way around it.
    await sql(reject(right.id), secondStaff);
    await fails(approve(wrong.id), secondStaff, "CF409");
    await sql(allChecks(wrong.id, "verify"), secondStaff);
    await fails(approve(wrong.id), secondStaff, "CF409");
    await sql(reopen(right.id), staff);
    await sql(allChecks(right.id, "verify"), staff);
    assert.equal(await sql(approve(right.id), secondStaff), "approved");
    assert.equal(await reasons(right.id), "checks_verified:competing_claim@1 evidence_mismatch@2 claim_reopened@1 checks_verified:competing_claim@1 checks_approved:competing_claim@2");
    assert.equal(await state(wrong.id), "rejected:open:reserved");
  });

  await t.test("cheap items need two people too once they are contested, and a claim its student took back stops counting", async () => {
    const { wrong, right } = await contested("bottles", "Hammered flask with pelican stamp");
    await fails(approve(right.id), secondStaff, "CF409");
    await sql(call("cf_cancel_claim", campus, literal(wrong.id), "'withdraw'"), otherStudent);
    assert.equal(await sql(approve(right.id), secondStaff), "approved");
  });

  await t.test("nobody vouches for two owners: only a person's latest check of an item counts", async () => {
    const { wrong, right } = await contested("clothing", "Mohair cardigan with acorn buttons");
    await sql(allChecks(wrong.id, "verify"), staff);
    await sql(allChecks(right.id, "verify"), staff);
    await fails(approve(wrong.id), secondStaff, "CF409");
    await sql(allChecks(wrong.id, "verify"), staff); // And back again.
    await fails(approve(right.id), secondStaff, "CF409");
    await sql(allChecks(right.id, "verify"), staff);
    assert.equal(await sql(approve(right.id), secondStaff), "approved");
  });

  await t.test("taking back a wrong approval returns the bypassed claims to the queue and approves nobody", async () => {
    const { itemId, wrong, right } = await contested("bags", "Suede duffel with heron clasp");
    const third = await makeReport(thirdStudent, "bags", "Suede duffel with heron clasp");
    const judged = await sql(submit(third.report, third.candidate, "A blue ribbon on the handle"), thirdStudent);
    await sql(reject(judged), staff);
    await sql(allChecks(wrong.id, "verify"), staff);
    assert.equal(await sql(approve(wrong.id), secondStaff), "approved");
    const pass = await sql("select token from public.cf_issue_pickup(" + campus + "," + literal(wrong.id) + ")", otherStudent);
    const revoke = [call("cf_cancel_claim", campus, literal(wrong.id), "'revoke'"), staff];
    assert.equal(oneWinner(await race(revoke, [revoke[0], secondStaff])), "rejected");
    await fails(redeem(pass), staff, "CF409");
    assert.equal(await state(right.id), "submitted:claim_pending:available");
    assert.equal(await sql("select coalesce(decision_by::text,'none') from public.claims where id=" + literal(right.id)), "none");
    assert.equal(await state(judged), "rejected:open:available", "a claim whose proof was judged stays closed");
    assert.equal(await state(wrong.id), "rejected:open:available");
    assert.equal(await sql("select count(*) from public.case_events where event_kind='claim_reopened' and entity_id=" + literal(right.id)), "1");
    await fails(approve(right.id), staff, "CF409");
    await sql(allChecks(right.id, "verify"), staff);
    assert.equal(await sql(approve(right.id), secondStaff), "approved");
    assert.ok((await sql(redeem(await issue(right.id)), staff)).includes(right.id));
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "returned");

    // A student who closed the report since is left alone.
    const next = await contested("bags", "Wicker pannier with magpie buckle");
    await sql(allChecks(next.wrong.id, "verify"), staff);
    await sql(approve(next.wrong.id), secondStaff);
    await sql(call("cf_close_report", campus, literal(next.right.report)), student);
    await sql(call("cf_cancel_claim", campus, literal(next.wrong.id), "'revoke'"), staff);
    assert.equal(await state(next.right.id), "rejected:closed:available");
  });

  await t.test("no pass and no handover on an approval that lacks its second person, however it came about", async () => {
    const { itemId, wrong, right } = await contested("bags", "Tweed holdall with lobster hook");
    // An approval as the rules allowed it before this migration.
    const old = (claim) => sql("update public.claims set status='approved',decision_by=" + literal(secondStaff) + ",decided_at=clock_timestamp() where id=" + literal(claim)
      + "; update public.found_items set status='reserved' where id=" + literal(itemId));
    await sql(reject(right.id), staff);
    await old(wrong.id);
    const ask = "select token from public.cf_issue_pickup(" + campus + "," + literal(wrong.id) + ")";
    await fails(ask, otherStudent, "CF409");
    const secret = "c".repeat(64);
    const forge = "insert into public.handover_authorizations(institution_id,claim_id,found_item_id,token_digest,expires_at) values ("
      + [campus, literal(wrong.id), literal(itemId), "encode(sha256(convert_to(" + literal(secret) + ",'UTF8')),'hex')", "now()+interval '10 minutes'"].join(",") + ")";
    await fails(forge, undefined, "CF409");
    // A pass that was already out when the rule arrived.
    await sql("alter table public.handover_authorizations disable trigger cf_pass_needs_approval");
    try { await sql(forge); } finally { await sql("alter table public.handover_authorizations enable trigger cf_pass_needs_approval"); }
    await fails(redeem(secret), staff, "CF409");
    assert.equal(await state(wrong.id), "approved:claim_pending:reserved", "a refused handover leaves nothing half done");
    assert.equal(await sql("select count(*) from public.handover_authorizations where consumed_at is not null and claim_id=" + literal(wrong.id)), "0");
    await sql(call("cf_cancel_claim", campus, literal(wrong.id), "'revoke'"), staff);
    for (const name of ["needs_two(c, c.claimant_id)", "standing_checks(c)"]) await fails("select cf_recovery." + name + " from public.claims c", staff, "42501");
  });

  await t.test("one key saves one record, also when the copies arrive together", async () => {
    const key = (n) => literal("abcdabcd-0000-4000-8000-" + String(n).padStart(12, "0"));
    const intake = (k, color = "'teal'", place = desk) => call("cf_quick_intake", campus, "'keys'", literal(place), "true", color, "null", "null", "null", "null", k);
    const items = () => sql("select count(*) from public.found_items where category='keys'");
    const before = Number(await items());
    const copies = await race2(...Array(12).fill([intake(key(1)), staff]));
    for (const { code, errors } of copies) assert.equal(code, 0, errors);
    assert.equal(new Set(copies.map(({ output }) => output)).size, 1);
    assert.equal(Number(await items()), before + 1);
    assert.equal(await sql("select count(*) from public.case_events where entity_id=" + literal(copies[0].output)), "1");
    await fails(intake(key(1), "'red'"), staff, "CF422");
    assert.notEqual(await sql(intake(key(1)), secondStaff), copies[0].output);
    // A refused save leaves nothing behind, so the corrected form can use the same key.
    await fails(intake(key(2), "'teal'", classroom), staff, "22023");
    await sql(intake(key(2)), staff);
    await fails(intake("null"), staff, "22023");
    for (const user of [student, outsideStaff]) await fails(intake(key(3)), user, "42501");
    await fails("select * from cf_recovery.saved_requests", staff, "42501");
    await fails("select cf_recovery.saved_before(" + campus + "," + key(1) + ",'quick_intake','[]')", staff, "42501");

    // The daily limit counts reports, not the tries it took to send them.
    const send = call("cf_create_lost_report", campus, "'bags'", "'Quilted tote'", "null", "null", "timestamptz '" + new Date().toISOString() + "'", key(4));
    const first = await sql(send, thirdStudent);
    for (let n = 0; n < 11; n++) assert.equal(await sql(send, thirdStudent), first);
    // Someone whose access ended can't ask what a key saved.
    const membership = " where institution_id=" + campus + " and user_id=" + literal(thirdStudent);
    await sql("update public.memberships set active=false" + membership);
    try { await fails(send, thirdStudent, "42501"); } finally { await sql("update public.memberships set active=true" + membership); }
  });

  await t.test("a used key with any changed field is refused, custody confirmation included", async () => {
    await newDay();
    const key = (n) => literal("abcdabcd-0000-4000-8001-" + String(n).padStart(12, "0")), when = (day) => "timestamptz '2026-12-0" + day + " 10:00Z'";
    await makeItem("other", "Bamboo parasol with crane motif");
    const target = await makeReport(otherStudent, "other", "Bamboo parasol with crane motif");
    // Each field: its name in the database, what is sent first, and what replaces it.
    const forms = {
      cf_create_lost_report: [otherStudent, { p_category: ["'bags'", "'keys'"], p_description: ["'Hessian pouch'", "'Hessian purse'"], p_color: ["'tan'", "null"],
        p_location_id: ["null", literal(desk)], p_occurred_at: [when(1), when(2)] }],
      cf_register_found_item: [staff, { p_category: ["'bags'", "'keys'"], p_description: ["'Hessian pouch'", "'Hessian purse'"], p_color: ["'tan'", "null"],
        p_location_id: ["null", literal(desk)], p_occurred_at: [when(1), when(2)], p_private_evidence: ["'Knot inside'", "'Bead inside'"], p_custody_note: ["null", "'Shelf D'"] }],
      cf_quick_intake: [staff, { p_category: ["'bags'", "'keys'"], p_received_location_id: [literal(desk), literal(classroom)], p_custody_confirmed: ["true", "false", "null"],
        p_color: ["'tan'", "null"], p_description: ["'Hessian pouch'", "null"], p_found_location_id: ["null", literal(classroom)], p_found_at: ["null", when(1)], p_storage_location: ["null", "'Shelf D'"] }],
      cf_submit_claim: [otherStudent, { p_report_id: [literal(target.report), literal(desk)], p_candidate_id: [literal(target.candidate), literal(desk)],
        p_details: ["'Notch near the grip'", "'Notch near the tip'"], p_context: ["'Left at the bus stop'", "'Left at the library'"], p_provenance: ["'Bought at the spring fair'", "null"] }],
    };
    const records = () => sql("select (select count(*) from public.lost_reports)||':'||(select count(*) from public.found_items)||':'||(select count(*) from public.claims)");
    let n = 0;
    for (const [name, [user, fields]] of Object.entries(forms)) {
      const k = key(++n), send = (changed = {}) => call(name, "p_institution_id=>" + campus, ...Object.entries(fields).map(([f, [first]]) => f + "=>" + (changed[f] ?? first)), "p_request_key=>" + k);
      // A field added to a function later has to be added here too.
      assert.equal(await sql("select string_agg(a, ',' order by a) from pg_proc p, unnest(p.proargnames) a where p.pronamespace='public'::regnamespace and p.proname=" + literal(name) + " and 'p_request_key'=any(p.proargnames)"),
        [...Object.keys(fields), "p_institution_id", "p_request_key"].sort().join(","));
      const first = await sql(send(), user), after = await records();
      for (const [field, [, ...others]] of Object.entries(fields)) for (const other of others) await fails(send({ [field]: other }), user, "CF422");
      assert.equal(await sql(send(), user), first);
      assert.equal(await records(), after);
    }
    // Not confirmed first: nothing is saved or remembered, and the corrected form can use the same key.
    const intake = (custody) => call("cf_quick_intake", campus, "'bags'", literal(desk), custody, "null", "null", "null", "null", "null", key(9)), before = await records();
    for (const custody of ["false", "null"]) await fails(intake(custody), staff, "22023");
    assert.equal(await records(), before);
    const saved = await sql(intake("true"), staff);
    await fails(intake("false"), staff, "CF422");
    assert.equal(await sql(intake("true"), staff), saved);
  });

  /* ---------- What the independent mentor found ---------- */
  const dismiss = (target, ids, site = institution) => call("cf_dismiss_matches", literal(site), literal(target), "array[" + ids.map(literal).join(",") + "]::uuid[]");
  const restore = (target) => call("cf_restore_matches", campus, literal(target));
  const notes = async (target, user) => JSON.parse(await sql(call("cf_match_notes", campus, literal(target)), user));
  const shown = async (target, user) => (await sql("select string_agg(description, '|' order by rank) from public.cf_report_candidates(" + campus + "," + literal(target) + ")", user)).split("|").filter(Boolean);
  const service = (statement) => sql("set role service_role;" + statement);
  const offered = async (target, owner) => JSON.parse(await service(call("cf_ai_match_context", campus, literal(target), literal(owner), "192"))).items.map(({ id }) => id);

  await t.test("a dismissed suggestion stays away from that report through every search, and from nothing else", async () => {
    await newDay();
    const label = "Pewter thimble with heron relief", other = "Pewter thimble with otter relief";
    const itemId = await makeItem("other", label);
    const mine = await makeReport(student, "other", label), theirs = await makeReport(otherStudent, "other", label);
    for (const [who, code] of [[otherStudent, "42501"], [staff, "42501"], [outsideStaff, "42501"]]) {
      await fails(dismiss(mine.report, [mine.candidate]), who, code);
      await fails(restore(mine.report), who, code);
      await fails(call("cf_match_notes", campus, literal(mine.report)), who, code);
    }
    await fails(dismiss(mine.report, [mine.candidate], otherInstitution), student, "42501");
    await fails(dismiss(mine.report, [theirs.candidate]), student, "CF409"); // Someone else's suggestion.
    await fails(dismiss(mine.report, [mine.candidate, theirs.candidate]), student, "CF409");
    assert.deepEqual(await shown(mine.report, student), [label], "a refused dismissal dismisses nothing");
    for (const bad of ["null", "'{}'::uuid[]", "array[null]::uuid[]", "array_fill(" + literal(mine.candidate) + "::uuid, array[4])"]) {
      await fails(call("cf_dismiss_matches", campus, literal(mine.report), bad), student, "22023");
    }

    assert.equal(await sql(dismiss(mine.report, [mine.candidate]), student), "1");
    assert.equal(await sql(dismiss(mine.report, [mine.candidate]), student), "1", "a lost answer can be asked for again");
    assert.deepEqual(await shown(mine.report, student), []);
    assert.deepEqual(await shown(mine.report, staff), [label], "staff still see what was suggested");
    assert.deepEqual(await notes(mine.report, student), { claimed: [], dismissed: 1 });

    // Searching again gives new ids. Neither matcher brings the item back, and a similar one still comes through.
    for (let n = 0; n < 2; n++) assert.equal(await match(mine.report, student), "0");
    assert.ok(!(await offered(mine.report, student)).includes(itemId));
    await makeItem("other", other);
    assert.equal(await match(mine.report, student), "1");
    assert.deepEqual(await shown(mine.report, student), [other]);

    // An answer from the AI service that was on its way during the dismissal may store the item, but the student doesn't get it.
    await service(call("cf_store_ai_matches", campus, literal(mine.report), literal(student), "'semantic'", "'test'", literal(JSON.stringify([{ found_item_id: itemId, score: 0.9, reasons: ["Related"] }])) + "::jsonb"));
    assert.deepEqual(await shown(mine.report, student), []);

    // Nobody else is affected: another student, the inventory, and the same student's new report.
    assert.deepEqual(await shown(theirs.report, otherStudent), [label]);
    assert.ok((await offered(theirs.report, otherStudent)).includes(itemId));
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId), staff), "available");
    const again = await makeReport(student, "other", label);
    assert.ok((await shown(again.report, student)).includes(label));

    assert.equal(await sql(restore(mine.report), student), "1");
    assert.equal(await sql(restore(mine.report), student), "0");
    assert.equal(await match(mine.report, student), "2");
    assert.deepEqual((await shown(mine.report, student)).sort(), [label, other]);

    await sql(call("cf_close_report", campus, literal(mine.report)), student);
    await fails(dismiss(mine.report, [await sql("select id from public.match_candidates where report_id=" + literal(mine.report) + " limit 1")]), student, "CF409");
    for (const user of [student, staff]) await fails("select * from cf_recovery.dismissed_matches", user, "42501");
  });

  await t.test("a dismissal and a search at the same moment never leave the item on screen", async () => {
    await newDay();
    const label = "Soapstone pendant with lizard etching";
    await makeItem("other", label);
    for (let round = 0; round < 4; round++) {
      const mine = await makeReport(student, "other", label);
      const [dismissed, searched] = await race2([dismiss(mine.report, [mine.candidate]), student], [call("cf_run_rules_match", campus, literal(mine.report)), student]);
      assert.equal(searched.code, 0, searched.errors);
      // Either the dismissal counted, or the search came first and the student is told that the list was replaced.
      if (dismissed.code === 0) assert.deepEqual(await shown(mine.report, student), []);
      else { assert.match(dismissed.errors, /\bCF409\b/); assert.deepEqual(await shown(mine.report, student), [label]); }
    }
  });

  await t.test("tag 936: a report whose only match was already refused says so, and only to its owner", async () => {
    await newDay();
    const label = "Lacquered chopstick box with gecko inlay", itemId = await makeItem("other", label);
    const first = await makeReport(student, "other", label), second = await makeReport(student, "other", label), theirs = await makeReport(otherStudent, "other", label);
    const claim = await sql(submit(first.report, first.candidate, "Splinter under the left hinge"), student);
    assert.deepEqual((await notes(second.report, student)).claimed, [{ status: "submitted", reportId: first.report }]);
    await sql(reject(claim), staff);
    assert.equal(await match(second.report, student), "1", "the matcher finds it");
    assert.deepEqual(await shown(second.report, student), [], "and the student can't claim it a second time");
    await fails(submit(second.report, second.candidate, "Another try"), student, "42501"); // That id is gone.
    const current = await sql("select id from public.match_candidates where report_id=" + literal(second.report));
    await fails(submit(second.report, current, "Another try with new words"), student, "CF409");
    assert.deepEqual((await notes(second.report, student)).claimed, [{ status: "rejected", reportId: first.report }]);
    // A different student is not held back, and a different item isn't either.
    assert.deepEqual(await notes(theirs.report, otherStudent), { claimed: [], dismissed: 0 });
    assert.deepEqual(await shown(theirs.report, otherStudent), [label]);
    const spare = "Lacquered pencil box with tiger inlay"; await makeItem("other", spare);
    assert.ok((await shown((await makeReport(student, "other", spare)).report, student)).includes(spare));
    // The way back: staff reopen, and the student may take it back and claim from the new report.
    await sql(reopen(claim), secondStaff);
    await sql(call("cf_cancel_claim", campus, literal(claim), "'withdraw'"), student);
    assert.deepEqual(await shown(second.report, student), [label]);
    assert.match(await sql(submit(second.report, current, "Splinter under the left hinge, and a burn mark"), student), /^[a-f0-9-]{36}$/);
    assert.equal(await sql("select count(*) from public.claims where found_item_id=" + literal(itemId)), "2");
  });

  await t.test("tag 469: the rules matcher refuses another maker or a contradicting color", async () => {
    await newDay();
    const place = "null", add = (description, color) => sql(call("cf_register_found_item", campus, "'bags'", literal(description), literal(color), place, "now()", "'Test inventory evidence'", "null"), staff);
    await add("Navy blue Adidas backpack with orange zipper", "Navy Blue");
    assert.equal(await match(await report(student, "bags", "Bright red Nike backpack with a white zipper", "'Red'"), student), "0");
    assert.equal(await match(await report(student, "bags", "Backpack with zipper and mesh pocket, torn strap", "'Red'"), student), "0", "red is not navy");
    assert.equal(await match(await report(student, "bags", "Adidas backpack, orange zipper", "'Blue'"), student), "1");
    assert.equal(await match(await report(student, "bags", "Backpack with orange zipper", "null"), student), "1", "nothing named, nothing contradicted");
  });

  await t.test("the rules matcher reads a maker's logo, and not a maker's store, and stays quick with many items", async () => {
    await newDay();
    const add = (category, description) => sql(call("cf_register_found_item", campus, literal(category), literal(description), "'Red'", "null", "now()", "'Test inventory evidence'", "null"), staff);
    const found = async (category, description) => match(await report(student, category, description, "'Red'"), student);
    await add("bags", "Quilted rucksack, mesh pocket, with an Adidas logo");
    assert.equal(await found("bags", "Quilted rucksack, mesh pocket, with Nike logo"), "0", "two logos, two bags");
    assert.equal(await found("bags", "Quilted rucksack, mesh pocket, has Nike swoosh"), "0");
    assert.equal(await found("bags", "Quilted rucksack, mesh pocket, with a towel with Nike logo"), "1", "the logo is the towel's");
    assert.equal(await found("bags", "Quilted rucksack, mesh pocket, left near the Nike store"), "1", "a store is a place");
    await add("electronics", "Foldable headphones over ear, Sony");
    assert.equal(await found("electronics", "Foldable headphones over ear, left in the Dell computer lab"), "1");
    // Before each step ran for all items at once, 300 items took over 3 seconds.
    await sql("insert into public.found_items(institution_id,category,description,color,occurred_at,status,registered_by) select institution_id,category,'Quilted rucksack, mesh pocket, orange zipper, Adidas '||n,color,occurred_at,status,registered_by from public.found_items, generate_series(1,300) n where description='Quilted rucksack, mesh pocket, with an Adidas logo'");
    const target = await report(student, "bags", "Quilted rucksack, mesh pocket, white zipper, Adidas", "'Red'"), started = Date.now();
    assert.equal(await match(target, student), "3");
    assert.ok(Date.now() - started < 3000, "took " + (Date.now() - started) + " ms");
  });

  const history = (user, { statuses = "null", search = "null", before = "null,null", limit = 25, site = institution } = {}) =>
    sql("select coalesce(json_agg(h), '[]') from public.cf_claim_history(" + [literal(site), statuses, search, before, limit].join(",") + ") h", user).then(JSON.parse);
  const historyCall = (...args) => "select * from public.cf_claim_history(" + args.join(",") + ")";
  const timeline = (claim, user = staff) => sql("select coalesce(json_agg(e), '[]') from public.cf_claim_timeline(" + campus + "," + literal(claim) + ") e", user).then(JSON.parse);

  await t.test("claim history finds every decided claim by status, tag, reference or words, page by page, for this campus's staff", async () => {
    await newDay();
    const label = "Damask bookmark with silver tassel 100%";
    const itemId = await makeItem("stationery", label), reference = await sql("select reference from public.found_items where id=" + literal(itemId));
    const made = {};
    for (const [name, user] of [["rejected", student], ["withdrawn", otherStudent], ["submitted", thirdStudent]]) {
      const target = await makeReport(user, "stationery", label);
      made[name] = { ...target, id: await sql(submit(target.report, target.candidate, "Private words of " + name), user) };
    }
    await sql(reject(made.rejected.id, "insufficient_evidence"), staff);
    await sql(call("cf_cancel_claim", campus, literal(made.withdrawn.id), "'withdraw'"), otherStudent);
    const found = await history(staff, { search: literal(reference.toLowerCase()) });
    assert.deepEqual(found.map((r) => [r.id, r.status, r.reason]), [[made.withdrawn.id, "withdrawn", null], [made.rejected.id, "rejected", "insufficient_evidence"], [made.submitted.id, "submitted", null]], "the last change first");
    assert.deepEqual(Object.keys(found[0]).sort(), ["id", "item_category", "item_description", "item_id", "item_reference", "item_status", "reason", "report_id", "risk", "status", "submitted_at", "tag", "updated_at"]);
    const text = JSON.stringify(found);
    for (const secret of ["Private words", "Test inventory evidence", student, otherStudent]) assert.ok(!text.includes(secret), secret);
    for (const row of found) assert.equal(row.tag, String(parseInt(row.report_id.replaceAll("-", "").slice(-6), 16) % 1000).padStart(3, "0"), "the number on the student's tag");

    const ids = (rows) => rows.map((r) => r.id);
    assert.deepEqual(ids(await history(staff, { statuses: "array['rejected']::public.cf_claim_status[]", search: "'100%'" })), [made.rejected.id], "% is a character, not a wildcard");
    assert.ok(ids(await history(staff, { search: literal("#" + found[1].tag) })).includes(made.rejected.id));
    assert.deepEqual(await history(staff, { search: "'no such thing'" }), []);
    for (const status of ["approved", "returned", "rejected", "withdrawn", "submitted"]) {
      const rows = await history(staff, { statuses: "array['" + status + "']::public.cf_claim_status[]", limit: 51 });
      assert.ok(rows.every((r) => r.status === status));
      assert.equal(rows.length, Math.min(51, Number(await sql("select count(*) from public.claims where institution_id=" + campus + " and status='" + status + "'"))));
    }
    // Page by page gives every claim once, also where several changed in the same moment.
    const all = Number(await count("claims")), seen = [];
    await sql("update public.claims set updated_at=(select max(updated_at) from public.claims) where id in (select id from public.claims order by updated_at desc limit 5)");
    for (let before = "null,null"; ;) {
      const page = await history(staff, { before, limit: 3 });
      seen.push(...ids(page));
      if (page.length < 3) break;
      before = literal(page.at(-1).updated_at) + "," + literal(page.at(-1).id);
    }
    assert.deepEqual([seen.length, new Set(seen).size], [all, all]);

    for (const user of [student, outsideStaff]) await fails(historyCall(campus), user, "42501");
    assert.deepEqual(await history(outsideStaff, { site: otherInstitution }), [], "another campus sees its own, which is empty");
    await fails(historyCall(literal(otherInstitution)), staff, "42501");
    for (const bad of [[campus, "null", "null", "now()"], [campus, "null", "null", "null", "null", "0"], [campus, "null", "null", "null", "null", "52"], [campus, "null", literal("x".repeat(101))]]) await fails(historyCall(...bad), staff, "22023");
    for (const role of ["anon", "service_role"]) await fails("set role " + role + ";" + historyCall(campus), undefined, "42501");
  });

  await t.test("the case timeline shows the first check, who did it and when, through rejection, reopening and return", async () => {
    await newDay();
    await sql("update auth.users set email=case id when " + literal(staff) + " then 'first@example.test' when " + literal(secondStaff) + " then 'second@example.test' else email end");
    const label = "Theremin with walnut cabinet", itemId = await makeItem("electronics", label), target = await makeReport(student, "electronics", label);
    const claim = await sql(submit(target.report, target.candidate, "Burn mark beside the dial"), student);
    await sql(allChecks(claim, "verify"), staff);
    const events = await count("verification_events") + await count("case_events");
    const first = (await timeline(claim)).at(-1);
    assert.deepEqual([first.kind, first.stage, first.actor_email, first.by_you, first.by_student], ["checks_verified", 1, "first@example.test", true, false]);
    assert.equal(first.at, JSON.parse(await sql("select to_json(created_at) from public.verification_events where claim_id=" + literal(claim))), "the moment it was recorded");
    await fails(approve(claim), staff, "CF409");
    assert.ok(!(await timeline(claim)).some((e) => e.kind === "claim_approved"), "a refused approval leaves no entry");
    assert.equal(await count("verification_events") + await count("case_events"), events, "reading writes nothing");

    await sql(reject(claim), secondStaff);
    await sql(reopen(claim), staff);
    await fails(approve(claim), secondStaff, "CF409"); // The first check from before the rejection doesn't count anymore.
    await sql(allChecks(claim, "verify"), secondStaff);
    await fails(approve(claim), secondStaff, "CF409");
    await sql(approve(claim), staff);
    // The student asks for a second pass, so the first one stops working.
    const stale = await issue(claim), pass = await issue(claim);
    await fails(redeem(stale), secondStaff, "CF409");
    await sql(redeem(pass), secondStaff);
    const told = (await timeline(claim, secondStaff)).filter((e) => !["found_registered", "lost_reported"].includes(e.kind));
    assert.deepEqual(told.map((e) => [e.kind, e.by_student ? "student" : e.actor_email.split("@")[0], e.stage ?? e.reason]), [
      ["claim_submitted", "student", null], ["checks_verified", "first", 1], ["claim_rejected", "second", "evidence_mismatch"], ["claim_reopened", "first", null],
      ["checks_verified", "second", 1], ["claim_approved", "first", 2], ["pickup_issued", "student", null],
      ["pickup_revoked", "student", null], ["pickup_issued", "student", null], ["returned", "second", null]]);
    const text = JSON.stringify(told);
    for (const secret of [stale, pass, "Burn mark"]) assert.ok(!text.includes(secret), "the history holds no pass and no private detail");
    assert.deepEqual(Object.keys(told[0]).sort(), ["actor_email", "at", "by_student", "by_you", "kind", "reason", "stage"]);
    assert.ok(told.every((e) => !e.by_student || e.actor_email === null), "a student's address isn't shown here");
    assert.ok(told.every((e, n) => !n || Date.parse(e.at) >= Date.parse(told[n - 1].at)));
    // Finished: it can't be reopened, by anyone, however often they ask.
    for (const outcome of await race2(...Array(6).fill([reopen(claim), staff]))) { assert.notEqual(outcome.code, 0); assert.match(outcome.errors, /\bCF409\b/); }
    assert.equal(await sql("select status from public.found_items where id=" + literal(itemId)), "returned");

    const read = "select * from public.cf_claim_timeline(" + campus + "," + literal(claim) + ")";
    for (const user of [student, otherStudent, outsideStaff]) await fails(read, user, "42501");
    await fails("select * from public.cf_claim_timeline(" + literal(otherInstitution) + "," + literal(claim) + ")", outsideStaff, "42501");
  });

  await t.test("a different part color alone only counts against an item, and a second contradiction refuses it", async () => {
    await newDay();
    const lost = await sql(call("cf_create_lost_report", campus, "'bags'", "'Taffeta rucksack with orange zippers, badger patch'", "'olive'", "null", "now()"), student);
    const item = async (words, color) => {
      const id = await sql(call("cf_register_found_item", campus, "'bags'", literal(words), literal(color), "null", "now()", "'Test inventory evidence'", "null"), staff);
      await match(lost, student); const got = (await shown(lost, student)).includes(words);
      await sql("update public.found_items set status='returned' where id=" + literal(id)); return got; // Only three are ever offered.
    };
    assert.equal(await item("Taffeta rucksack with orange zippers, badger patch", "olive"), true, "the same bag");
    assert.equal(await item("Taffeta rucksack, badger patch", "olive"), true, "a part nobody described says nothing");
    assert.equal(await item("Taffeta rucksack with black zippers, badger patch", "olive"), true, "one difference can be a mistake");
    assert.equal(await item("Taffeta rucksack with black zippers, badger patch", "red"), false, "two can't");
  });

  await t.test("the safety tips are remembered for each student and each campus, and nobody else", async () => {
    const seen = call("cf_tips_seen", campus), mark = call("cf_mark_tips_seen", campus);
    assert.equal(await sql(seen, student), "f");
    for (let n = 0; n < 2; n++) assert.equal(await sql(mark, student), "t"); // Closing it on two devices is fine.
    assert.deepEqual([await sql(seen, student), await sql(seen, otherStudent)], ["t", "f"]);
    for (const what of [seen, mark]) for (const user of [staff, outsideStaff]) await fails(what, user, "42501");
    for (const name of ["cf_tips_seen", "cf_mark_tips_seen"]) {
      await fails(call(name, literal(otherInstitution)), student, "42501");
      for (const role of ["anon", "service_role"]) await fails("set role " + role + ";" + call(name, campus), undefined, "42501");
    }
    await fails("select * from cf_recovery.tips_seen", student, "42501");
    assert.equal(await sql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema='cf_recovery' and table_name='tips_seen'"), "institution_id,user_id", "no time and nothing about the student's things");
  });

  await t.test("numbers for a period follow the day an item came in and the day it went back", async () => {
    const site = "abababab-abab-4bab-8bab-abababababab", spot = "abababab-abab-4bab-8bab-abababababa1", member = (id, role) => "(" + [site, id, role].map(literal).join(",") + ")";
    await sql("insert into public.institutions(id,name) values (" + literal(site) + ",'Period'); insert into public.campus_locations(id,institution_id,name) values (" + literal(spot) + "," + literal(site) + ",'Atrium');"
      + "insert into public.memberships(institution_id,user_id,role) values " + member(staff, "staff") + "," + member(secondStaff, "staff") + "," + member(student, "student"));
    // [found, received, returned, place]. Found long before it came in, as the mentor's Dec 4 keys were.
    const cases = [["2026-12-04T10:00Z", "2026-12-20T18:00Z", null, true], ["2026-11-01T10:00Z", "2026-11-02T10:00Z", "2026-12-20T12:00Z", true],
      ["2026-11-01T10:00Z", "2026-11-03T10:00Z", "2026-11-05T10:00Z", false], ["2026-12-21T06:59:59Z", "2026-12-21T06:59:59Z", null, false], ["2026-12-21T07:00Z", "2026-12-21T07:00Z", null, true]];
    for (const [n, [found, received, returned, placed]] of cases.entries()) {
      const item = "abababab-abab-4bab-8bab-aaaaaaaaaa0" + n, lost = "abababab-abab-4bab-8bab-bbbbbbbbbb0" + n, claim = "abababab-abab-4bab-8bab-cccccccccc0" + n, candidate = "abababab-abab-4bab-8bab-dddddddddd0" + n;
      await sql("insert into public.found_items(id,institution_id,registered_by,category,description,occurred_at,received_at,location_id,status) values ("
        + [literal(item), literal(site), literal(staff), "'bottles'", "'Fixture'", literal(found), literal(received), placed ? literal(spot) : "null", returned ? "'returned'" : "'available'"].join(",") + ")");
      if (!returned) continue;
      await sql("insert into public.lost_reports(id,institution_id,owner_id,category,description,occurred_at,status) values (" + [lost, site, student, "bottles", "Fixture", found, "resolved"].map(literal).join(",") + ");"
        + "insert into public.match_candidates(id,institution_id,report_id,found_item_id,rank,score,method,version,reasons) values (" + [candidate, site, lost, item].map(literal).join(",") + ",1,1,'semantic','x','[]');"
        + "insert into public.claims(id,institution_id,report_id,found_item_id,candidate_id,claimant_id,risk,status,decision_by,decided_at) values (" + [claim, site, lost, item, candidate, student, "low", "returned", staff, returned].map(literal).join(",") + ");"
        // The database stamps every event itself, so nothing can be dated back. Only this fixture may.
        + "alter table public.case_events disable trigger cf_case_events_stamp;"
        + "insert into public.case_events(institution_id,actor_id,entity_kind,entity_id,event_kind,created_at) values (" + [site, staff, "claim", claim, "returned", returned].map(literal).join(",") + ");"
        + "alter table public.case_events enable trigger cf_case_events_stamp");
    }
    const period = async (from, to, user = staff) => JSON.parse(await sql(call("cf_recovery_period", literal(site), from ? literal(from) : "null", to ? literal(to) : "null"), user));
    const day = 86400;
    assert.deepEqual(await period(), { logged: 5, returned: 2, placeUnknown: 2, places: [{ name: "Atrium", count: 3 }], medianReturnSeconds: (2 * day + 48 * day + 7200) / 2 });
    // Dec 20 in Phoenix is 07:00Z to 07:00Z. The item returned that day came in weeks before, and it counts.
    assert.deepEqual(await period("2026-12-20T00:00-07:00", "2026-12-21T00:00-07:00"), { logged: 2, returned: 1, placeUnknown: 1, places: [{ name: "Atrium", count: 1 }], medianReturnSeconds: 48 * day + 7200 });
    assert.equal((await period("2026-12-21T00:00-07:00")).logged, 1, "the start of the day belongs to the day");
    assert.deepEqual(await period("2026-12-01T00:00Z", "2026-12-10T00:00Z"), { logged: 0, returned: 0, placeUnknown: 0, places: [], medianReturnSeconds: null }, "the day it was found doesn't count");
    await fails(call("cf_recovery_period", literal(site), "now()", "now()"), staff, "22023");
    await fails(call("cf_recovery_period", literal(site)), student, "42501");
    await fails(call("cf_recovery_period", literal(site)), outsideStaff, "42501");
  });

  await t.test("after the changeover nothing can be saved without a key, and the way back works", async () => {
    await newDay();
    const last = "20261224080000_require_request_key", key = (n) => literal("abcdabcd-0000-4000-8002-" + String(n).padStart(12, "0")), before = await shape();
    const refused = async (why) => { const r = await capture(connection(), await readFile("supabase/pending/" + last + ".sql", "utf8")); assert.notEqual(r.code, 0); assert.match(r.errors, why); assert.equal(await shape(), before); };
    const report = (...k) => [call("cf_create_lost_report", campus, "'bags'", "'Jute satchel'", "null", "null", "now()", ...k), thirdStudent];
    const found = (...k) => [call("cf_register_found_item", campus, "'bags'", "'Jute satchel'", "null", "null", "now()", "'Bead inside'", "null", ...k), staff];
    const intake = (...k) => [call("cf_quick_intake", campus, "'bags'", literal(desk), "true", "null", "null", "null", "null", "null", ...k), staff];
    await makeItem("other", "Rattan hoop with felt swallow");
    const target = await makeReport(thirdStudent, "other", "Rattan hoop with felt swallow");
    const claim = (...k) => [call("cf_submit_claim", campus, literal(target.report), literal(target.candidate), "'Notch near the grip'", "'Left at the bus stop'", "'Bought at the spring fair'", ...k), thirdStudent];
    await refused(/\b55000\b/); // The old app saved last.
    await sql(...intake(key(1)));
    await sql(...intake()); // Both are in use, and the old one is newer.
    await refused(/\b55000\b/);
    await sql(...report(key(2)));
    await run("pending/" + last);
    const saves = [report, found, intake, claim];
    for (const [n, save] of saves.entries()) {
      const [statement, user] = save();
      await fails(statement, user, "42501");
      for (const role of ["anon", "service_role"]) await fails("set role " + role + ";" + statement, undefined, "42501");
      const id = await sql(...save(key(10 + n)));
      assert.match(id, /^[a-f0-9-]{36}$/);
      if (save !== report && save !== found) assert.equal(await sql(...save(key(10 + n))), id); // The other two send now(), so they differ.
      await fails(save("null")[0], user, "22023");
    }
    // No role a browser can have may write the rows itself.
    for (const table of ["lost_reports", "found_items", "claims"]) for (const role of ["anon", "authenticated"]) {
      assert.equal(await sql("select has_table_privilege('" + role + "','public." + table + "','insert') or has_any_column_privilege('" + role + "','public." + table + "','insert')"), "f");
    }
    await run("rollback/" + last);
    assert.equal(await shape(), before);
    await sql(...report());
  });
});
