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
 await db.exec(await readFile("supabase/migrations/202612200001_foundation.sql","utf8"));
 await db.exec(`insert into auth.users values ('${S}'),('${S2}'),('${F}'),('${F2}'); insert into public.institutions(id,name) values ('${A}','Demo A'),('${B}','Demo B');
 insert into public.memberships(institution_id,user_id,role) values ('${A}','${S}','student'),('${A}','${S2}','student'),('${A}','${F}','staff'),('${B}','${F2}','staff');`);
 const as=async(id:string,role="authenticated")=>{await db.exec("reset role;");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec("set role "+role)};
 const report=(inst:string)=>db.query<{id:string}>("select public.cf_create_lost_report($1,'electronics','Silver headphones',null,null,now()) as id",[inst]);
 const found=(inst:string,evidence="unique synthetic scratch")=>db.query<{id:string}>("select public.cf_register_found_item($1,'electronics','Silver headphones',null,null,now(),$2,null) as id",[inst,evidence]);
 let reportId="",itemId="";
 await t.test("migration creates thirteen RLS-enabled tables and private bucket",async()=>{
 const r=await db.query<{count:number}>("select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity");
 assert.equal(r.rows[0].count,13);assert.equal((await db.query<{public:boolean}>("select public from storage.buckets where id='campusfound-items'")).rows[0].public,false);
 });
 await t.test("student can create and read own persisted report",async()=>{await as(S);reportId=(await report(A)).rows[0].id;const r=await db.query<{id:string}>("select id from public.lost_reports");assert.deepEqual(r.rows,[{id:reportId}]);});
 await t.test("other student cannot see report",async()=>{await as(S2);assert.equal((await db.query("select * from public.lost_reports")).rows.length,0);});
 await t.test("student cannot register staff inventory",async()=>{await as(S);await assert.rejects(found(A),/forbidden/);});
 await t.test("student cannot report for a different institution",async()=>{await as(S);await assert.rejects(report(B),/forbidden/);});
 await t.test("staff registers item and evidence in one operation",async()=>{await as(F);itemId=(await found(A)).rows[0].id;assert.equal((await db.query("select id from public.found_items")).rows.length,1);assert.equal((await db.query("select identifying_detail from public.found_evidence")).rows.length,1);});
 await t.test("student cannot read found inventory or restricted evidence",async()=>{await as(S);assert.equal((await db.query("select * from public.found_items")).rows.length,0);assert.equal((await db.query("select * from public.found_evidence")).rows.length,0);});
 await t.test("other institution staff cannot read inventory or evidence",async()=>{await as(F2);assert.equal((await db.query("select * from public.found_items")).rows.length,0);assert.equal((await db.query("select * from public.found_evidence")).rows.length,0);await assert.rejects(found(A),/forbidden/);});
 await t.test("direct role escalation and status mutation blocked",async()=>{await as(S);await assert.rejects(db.query("update public.memberships set role='staff'"),/permission denied/);await assert.rejects(db.query("update public.lost_reports set status='resolved'"),/permission denied/);await as(F);await assert.rejects(db.query("update public.found_items set status='returned'"),/permission denied/);});
 await t.test("private digest and candidate tables unavailable to clients",async()=>{await as(S);await assert.rejects(db.query("select * from public.handover_authorizations"),/permission denied/);await assert.rejects(db.query("select * from public.match_candidates"),/permission denied/);});
 await t.test("anonymous RPC and table reads denied",async()=>{await as("","anon");await assert.rejects(report(A),/permission denied/);await assert.rejects(db.query("select * from public.lost_reports"),/permission denied/);});
 await t.test("invalid evidence rolls back found item and leaves one audit entry",async()=>{await as(F);await assert.rejects(found(A,"x"),/check constraint/);assert.equal((await db.query("select id from public.found_items")).rows.length,1);const r=await db.query<{entity_id:string}>("select entity_id from public.case_events where event_kind='found_registered'");assert.deepEqual(r.rows,[{entity_id:itemId}]);});
 await t.test("inactive membership revokes future operations",async()=>{await db.exec("reset role");await db.query("update public.memberships set active=false where user_id=$1",[S]);await as(S);assert.equal((await db.query("select * from public.lost_reports")).rows.length,0);await assert.rejects(report(A),/forbidden/);});
 }finally{await db.close();}
});
