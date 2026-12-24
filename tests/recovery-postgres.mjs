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
  // The state before this release, then its four migrations forward, back and forward again. test-database has the first three.
  const release = ["20261224072429_wider_ai_search", "20261224072544_retry_safe_saves", "20261224072631_recorder_cannot_approve_alone", "20261224080000_require_request_key"];
  const shapes = [await shape()];
  for (const name of release) { await run("migrations/" + name); shapes.push(await shape()); }
  assert.equal(new Set(shapes).size, release.length + 1, "each migration changes something the comparison can see");
  for (let n = release.length; n-- > 0;) { await run("rollback/" + release[n]); assert.equal(await shape(), shapes[n], "rollback of " + release[n]); }
  for (const name of release) await run("migrations/" + name);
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

  await t.test("a new rival voids earlier attestations, and revocation lets the bypassed rival claim again", async () => {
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
    assert.match(await sql(submit(third.report, third.candidate, "Third account of the item"), thirdStudent), /^[a-f0-9-]{36}$/);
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

  await t.test("after the changeover nothing can be saved without a key, and the way back works", async () => {
    await newDay();
    const last = "20261224080000_require_request_key", key = (n) => literal("abcdabcd-0000-4000-8002-" + String(n).padStart(12, "0")), before = await shape();
    const refused = async (why) => { const r = await capture(connection(), await readFile("supabase/migrations/" + last + ".sql", "utf8")); assert.notEqual(r.code, 0); assert.match(r.errors, why); assert.equal(await shape(), before); };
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
    await run("migrations/" + last);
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
