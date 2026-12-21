import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
// Embedded PostgreSQL. This mimics the relevant Supabase auth/storage interface for SQL tests.
// It does not establish real Supabase sessions or test production storage policies.
const A="11111111-1111-4111-8111-111111111111", B="22222222-2222-4222-8222-222222222222";
const S="33333333-3333-4333-8333-333333333333", S2="44444444-4444-4444-8444-444444444444", F="55555555-5555-4555-8555-555555555555", F2="66666666-6666-4666-8666-666666666666";
test("embedded database foundation",async t=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth,public to authenticated,anon;
 grant execute on function auth.uid() to authenticated,anon;
 create table storage.buckets(id text primary key,name text not null,public boolean not null,file_size_limit bigint,allowed_mime_types text[]);`);
 await db.exec(await readFile("supabase/migrations/20261220183702_campusfound_foundation.sql","utf8"));
 await db.exec(await readFile("supabase/migrations/20261220183703_rules_matching.sql","utf8"));
 await db.exec(`insert into auth.users values ('${S}'),('${S2}'),('${F}'),('${F2}'); insert into public.institutions(id,name) values ('${A}','Demo A'),('${B}','Demo B');
 insert into public.memberships(institution_id,user_id,role) values ('${A}','${S}','student'),('${A}','${S2}','student'),('${A}','${F}','staff'),('${B}','${F2}','staff');`);
 const LA="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", LB="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
 await db.query("insert into public.campus_locations(id,institution_id,name) values($1,$2,'Library A'),($3,$4,'Library B')",[LA,A,LB,B]);
 const as=async(id:string,role="authenticated")=>{await db.exec("reset role;");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec("set role "+role)};
 const report=(inst:string)=>db.query<{id:string}>("select public.cf_create_lost_report($1,'electronics','Silver headphones',null,null,now()) as id",[inst]);
 const found=(inst:string,evidence="unique synthetic scratch")=>db.query<{id:string}>("select public.cf_register_found_item($1,'electronics','Silver headphones',null,null,now(),$2,null) as id",[inst,evidence]);
 let reportId="",itemId="";
 await t.test("migration creates thirteen RLS-enabled tables and private bucket",async()=>{
 const r=await db.query<{count:number}>("select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity");
 assert.equal(r.rows[0].count,13);assert.equal((await db.query<{public:boolean}>("select public from storage.buckets where id='campusfound-items'")).rows[0].public,false);
 });
 await t.test("locations are institution-scoped for student and staff",async()=>{
  await as(S);assert.deepEqual((await db.query("select id,name from public.campus_locations")).rows,[{id:LA,name:"Library A"}]);
  await as(F);assert.deepEqual((await db.query("select id,name from public.campus_locations")).rows,[{id:LA,name:"Library A"}]);
  await as(F2);assert.deepEqual((await db.query("select id,name from public.campus_locations")).rows,[{id:LB,name:"Library B"}]);
  await as("","anon");await assert.rejects(db.query("select id,name from public.campus_locations"),/permission denied/);
 });
 await t.test("cross-institution location IDs are rejected by intake foreign keys",async()=>{
  await as(S);await assert.rejects(db.query("select public.cf_create_lost_report($1,'electronics','Silver headphones',null,$2,now())",[A,LB]),/foreign key/);
  await as(F);await assert.rejects(db.query("select public.cf_register_found_item($1,'electronics','Silver headphones',null,$2,now(),'Hidden mark',null)",[A,LB]),/foreign key/);
 });
 await t.test("student can create and read own persisted report",async()=>{await as(S);reportId=(await report(A)).rows[0].id;const r=await db.query<{id:string}>("select id from public.lost_reports");assert.deepEqual(r.rows,[{id:reportId}]);});
 await t.test("other student cannot see report",async()=>{await as(S2);assert.equal((await db.query("select * from public.lost_reports")).rows.length,0);});
 await t.test("student cannot register staff inventory",async()=>{await as(S);await assert.rejects(found(A),/forbidden/);});
 await t.test("student cannot report for a different institution",async()=>{await as(S);await assert.rejects(report(B),/forbidden/);});
 await t.test("staff registers item and evidence in one operation",async()=>{await as(F);itemId=(await found(A)).rows[0].id;assert.equal((await db.query("select id from public.found_items")).rows.length,1);assert.equal((await db.query("select identifying_detail from public.found_evidence")).rows.length,1);});

 await t.test("owner runs rules matching and gets a labeled, reasoned candidate",async()=>{
  await as(S);
  const n=await db.query<{n:number}>("select public.cf_run_rules_match($1,$2) as n",[A,reportId]);
  assert.equal(n.rows[0].n,1);
  const c=await db.query<{rank:number;method:string;reasons:string[];score:string}>("select * from public.cf_report_candidates($1,$2)",[A,reportId]);
  assert.equal(c.rows.length,1);assert.equal(c.rows[0].rank,1);assert.equal(c.rows[0].method,"rules_only");
  assert.ok(c.rows[0].reasons.includes("Same category"));assert.ok(Number(c.rows[0].score)>=0.45&&Number(c.rows[0].score)<=1);
 });
 await t.test("candidate projection never exposes private evidence",async()=>{
  await as(S);const c=await db.query("select * from public.cf_report_candidates($1,$2)",[A,reportId]);
  assert.ok(!JSON.stringify(c.rows).includes("unique synthetic scratch"));
 });
 await t.test("matching is idempotent and replaces stale candidates",async()=>{
  await as(S);await db.query("select public.cf_run_rules_match($1,$2)",[A,reportId]);
  await db.exec("reset role");assert.equal((await db.query("select id from public.match_candidates")).rows.length,1);
 });
 await t.test("other student cannot run or read matches for a report",async()=>{
  await as(S2);await assert.rejects(db.query("select public.cf_run_rules_match($1,$2)",[A,reportId]),/forbidden/);
  await assert.rejects(db.query("select * from public.cf_report_candidates($1,$2)",[A,reportId]),/forbidden/);
 });
 await t.test("other institution staff cannot read candidates; own staff can",async()=>{
  await as(F2);await assert.rejects(db.query("select * from public.cf_report_candidates($1,$2)",[A,reportId]),/forbidden/);
  assert.equal((await db.query("select * from public.cf_report_candidates($1,$2)",[B,reportId])).rows.length,0);
  await as(F);assert.equal((await db.query("select * from public.cf_report_candidates($1,$2)",[A,reportId])).rows.length,1);
 });
 await t.test("staff cannot run student matching and clients cannot forge candidates",async()=>{
  await as(F);await assert.rejects(db.query("select public.cf_run_rules_match($1,$2)",[A,reportId]),/forbidden/);
  await as(S);await assert.rejects(db.query("insert into public.match_candidates(institution_id,report_id,found_item_id,rank,score,method,version,reasons) values($1,$2,$3,1,1,'rules_only','x','[]')",[A,reportId,itemId]),/permission denied/);
 });
 await t.test("different category yields explicit no match",async()=>{
  await as(S);const k=await db.query<{id:string}>("select public.cf_create_lost_report($1,'keys','Blue keyring with two keys',null,null,now()) as id",[A]);
  assert.equal((await db.query<{n:number}>("select public.cf_run_rules_match($1,$2) as n",[A,k.rows[0].id])).rows[0].n,0);
 });

 await t.test("category + color with no description overlap reveals nothing (anti-fishing)",async()=>{
  await as(F);await db.query("select public.cf_register_found_item($1,'wallets','Leather wallet with front snap','black',null,now(),'synthetic hidden mark',null)",[A]);
  await as(S);const g=await db.query<{id:string}>("select public.cf_create_lost_report($1,'wallets','zzqx qqzv blorp','black',null,now()) as id",[A]);
  assert.equal((await db.query<{n:number}>("select public.cf_run_rules_match($1,$2) as n",[A,g.rows[0].id])).rows[0].n,0);
 });
 await t.test("typing the color into the description does not bypass the overlap gate",async()=>{
  await as(S);const g=await db.query<{id:string}>("select public.cf_create_lost_report($1,'wallets','black zzqx qqzv','black',null,now()) as id",[A]);
  assert.equal((await db.query<{n:number}>("select public.cf_run_rules_match($1,$2) as n",[A,g.rows[0].id])).rows[0].n,0);
 });
 await t.test("a genuine description still matches",async()=>{
  await as(S);const g=await db.query<{id:string}>("select public.cf_create_lost_report($1,'wallets','lost my leather wallet with front snap','black',null,now()) as id",[A]);
  assert.equal((await db.query<{n:number}>("select public.cf_run_rules_match($1,$2) as n",[A,g.rows[0].id])).rows[0].n,1);
 });
 await t.test("loss dates older than 60 days are rejected",async()=>{
  await as(S);await assert.rejects(db.query("select public.cf_create_lost_report($1,'wallets','Black leather wallet',null,null,'2000-01-01T00:00:00Z')",[A]),/invalid occurrence/);
 });
 await t.test("staff can read own institution lost reports, not others",async()=>{
  await as(F);assert.ok((await db.query("select id from public.lost_reports")).rows.length>=1);
  await as(F2);assert.equal((await db.query("select id from public.lost_reports")).rows.length,0);
 });
 await t.test("student cannot read found inventory or restricted evidence",async()=>{await as(S);assert.equal((await db.query("select * from public.found_items")).rows.length,0);assert.equal((await db.query("select * from public.found_evidence")).rows.length,0);});
 await t.test("other institution staff cannot read inventory or evidence",async()=>{await as(F2);assert.equal((await db.query("select * from public.found_items")).rows.length,0);assert.equal((await db.query("select * from public.found_evidence")).rows.length,0);await assert.rejects(found(A),/forbidden/);});
 await t.test("direct role escalation and status mutation blocked",async()=>{await as(S);await assert.rejects(db.query("update public.memberships set role='staff'"),/permission denied/);await assert.rejects(db.query("update public.lost_reports set status='resolved'"),/permission denied/);await as(F);await assert.rejects(db.query("update public.found_items set status='returned'"),/permission denied/);});
 await t.test("private digest and candidate tables unavailable to clients",async()=>{await as(S);await assert.rejects(db.query("select * from public.handover_authorizations"),/permission denied/);await assert.rejects(db.query("select * from public.match_candidates"),/permission denied/);});
 await t.test("anonymous RPC and table reads denied",async()=>{await as("","anon");await assert.rejects(report(A),/permission denied/);await assert.rejects(db.query("select * from public.lost_reports"),/permission denied/);});
 await t.test("invalid evidence rolls back found item and leaves one audit entry",async()=>{await as(F);const items=async()=>(await db.query("select id from public.found_items")).rows.length;const audits=async()=>(await db.query("select id from public.case_events where event_kind='found_registered'")).rows.length;
 const [i0,a0]=[await items(),await audits()];await assert.rejects(found(A,"x"),/check constraint/);assert.equal(await items(),i0);assert.equal(await audits(),a0);assert.equal(a0,i0);});
 await t.test("claim reference blocks replacement and preserves prior candidate",async()=>{
  await as(S);await db.query("select public.cf_run_rules_match($1,$2)",[A,reportId]);
  const before=(await db.query<{id:string}>("select id from public.cf_report_candidates($1,$2)",[A,reportId])).rows[0].id;
  await db.exec("reset role");
  await db.query("insert into public.claims(institution_id,report_id,found_item_id,candidate_id,claimant_id) values($1,$2,$3,$4,$5)",[A,reportId,itemId,before,S]);
  await as(S);await assert.rejects(db.query("select public.cf_run_rules_match($1,$2)",[A,reportId]),/claim exists/);
  assert.equal((await db.query<{id:string}>("select id from public.cf_report_candidates($1,$2)",[A,reportId])).rows[0].id,before);
 });
 await t.test("a student is capped at 10 new reports per 24 hours",async()=>{
  await as(S);let err:unknown=null;for(let i=0;i<12&&!err;i++){try{await report(A);}catch(e){err=e;}}
  assert.match(String(err),/report limit reached/);
  await db.exec("reset role");assert.equal((await db.query<{n:number}>("select count(*)::int as n from public.lost_reports where owner_id=$1",[S])).rows[0].n,10);
 });
 await t.test("inactive membership revokes future operations",async()=>{await db.exec("reset role");await db.query("update public.memberships set active=false where user_id=$1",[S]);await as(S);assert.equal((await db.query("select * from public.lost_reports")).rows.length,0);await assert.rejects(report(A),/forbidden/);});
 }finally{await db.close();}
});
