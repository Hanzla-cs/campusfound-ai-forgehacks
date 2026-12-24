// Actual Next HTTP handlers + local mock Auth/PostgREST, not real Supabase / RLS.
// No external URL or project secret. Run after npm run build.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
const A="11111111-1111-4111-8111-111111111111", B="22222222-2222-4222-8222-222222222222";
const S="33333333-3333-4333-8333-333333333333", F="55555555-5555-4555-8555-555555555555";
const R="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", I="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", L="cccccccc-cccc-4ccc-8ccc-cccccccccccc", C="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const now=Math.floor(Date.now()/1000), occurredAt=new Date().toISOString();
const users=Object.fromEntries([[S,"student"],[F,"staff"]].map(([id,role])=>[id,{id,aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{},created_at:occurredAt,mockRole:role}]));
const jwt=id=>[b64({alg:"HS256",typ:"JWT"}),b64({sub:id,exp:now+3600,role:"authenticated"}),"bW9jay1zaWduYXR1cmU"].join(".");
const tokens=new Map(Object.keys(users).map(id=>[jwt(id),id]));
const cookie=id=>"sb-127-auth-token=base64-"+b64({access_token:jwt(id),refresh_token:"mock-refresh",expires_at:now+3600,expires_in:3600,token_type:"bearer",user:users[id]});
const report={id:R,institution_id:A,category:"electronics",description:"Silver headphones",color:"silver",location_id:L,occurred_at:occurredAt,status:"open",created_at:occurredAt};
const KEY="abababab-abab-4bab-8bab-abababababab";
const item={...report,id:I,status:"available",reference:"CF-0123456789",received_at:occurredAt,received_location_id:L,storage_location:null};
const claim={id:C,institution_id:A,report_id:R,candidate_id:C,status:"submitted",risk:"high",created_at:occurredAt,updated_at:occurredAt};
const token="7".repeat(64);
const receipt={claim_id:C,report_id:R,item_id:I,returned_at:occurredAt};
const preview={claim_id:C,item_description:"Silver headphones",item_category:"electronics",item_color:"silver",item_reference:"CF-0123456789",storage_location:"Drawer 2",claimant_email:"student@example.test",expires_at:occurredAt};
const claimInput={institutionId:A,reportId:R,candidateId:C,privateEvidence:{details:"Hidden zipper tab",context:"Campus reading room",provenance:"Verified purchase receipt"}};
const candidate={id:C,rank:1,score:"0.83",description:"Silver headphones",category:"electronics",color:"silver",location_label:"Library",reasons:["Same category"],method:"rules_only",version:"rules-v2",privateEvidence:"mock-only-hidden"};
const safeFields="id,institution_id,category,description,color,location_id,occurred_at,status,created_at";
const input={institutionId:A,category:"electronics",description:"Silver headphones",color:"silver",locationId:L,occurredAt};
let historyAsked, periodFrom, mode="normal", runs=0, reportCreates=0, intakeCreates=0;
const badRequests=[];
const reply=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(data));};
const error=(res,status,code)=>reply(res,status,{code,message:"Synthetic provider failure: never echo this",details:"mock hidden detail",hint:null});
const mock=createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,"http://127.0.0.1"), p=u.pathname, q=u.searchParams;
  if(mode==="auth_hangs"&&p.startsWith("/auth/v1/"))return; // Never answers.
  if(mode==="auth_down"&&p.startsWith("/auth/v1/"))return error(res,500,"unexpected_failure");
  if(mode==="auth_busy"&&p==="/auth/v1/token")return error(res,429,"over_request_rate_limit");
  if(p==="/auth/v1/token"){
   assert.equal(q.get("grant_type"),"password");let raw="";for await(const chunk of req)raw+=chunk;const {email,password}=JSON.parse(raw);
   const id={"student@example.test":S,"staff@example.test":F}[email];
   if(!id||password!=="mock-password")return error(res,400,"invalid_credentials");
   return reply(res,200,{access_token:jwt(id),refresh_token:"mock-refresh",expires_in:3600,expires_at:now+3600,token_type:"bearer",user:users[id]});
  }
  const id=tokens.get(req.headers.authorization?.replace(/^Bearer /,"")); const role=users[id]?.mockRole;
  if(p==="/auth/v1/user"){if(!id)return error(res,401,"bad_jwt");return reply(res,200,users[id]);}
  if(!id)return error(res,401,"bad_jwt");
  if(p==="/rest/v1/memberships"){
   if(mode==="membership_failure")return error(res,500,"XX000");
   assert.equal(q.get("user_id"),"eq."+id);assert.equal(q.get("active"),"eq.true");
   if(mode==="no_membership")return reply(res,200,[]);
   if(q.has("institution_id"))return reply(res,200,q.get("institution_id")==="eq."+A?[{role}]:[]);
   return reply(res,200,[{institution_id:A,role,institutions:{name:"Synthetic campus"}}]);
  }
  if(p==="/rest/v1/campus_locations"){assert.equal(q.get("institution_id"),"eq."+A);assert.equal(q.get("select"),"id,name");return reply(res,200,[{id:L,name:"Library"}]);}
  if(p==="/rest/v1/claims"){
   assert.equal(q.get("institution_id"),"eq."+A);
   assert.ok(!q.get("select").includes("found_item_id"));
   return reply(res,200,[claim]);
  }
  if(p==="/rest/v1/lost_reports"||p==="/rest/v1/found_items"){
   if(mode==="read_failure")return error(res,500,"XX000");
   assert.equal(q.get("institution_id"),"eq."+A);assert.equal(q.get("select"),p.endsWith("found_items")?safeFields+",reference,received_at,received_location_id,storage_location":safeFields);
   if(p.endsWith("lost_reports")){assert.equal(role,"student");assert.equal(q.get("owner_id"),"eq."+S);}
   else assert.equal(role,"staff");
   let rows=[p.endsWith("lost_reports")?report:item];if(q.has("id"))rows=rows.filter(row=>["eq."+row.id,"in.("+row.id+")"].includes(q.get("id")));
   return reply(res,200,req.headers.accept?.includes("vnd.pgrst.object")?rows[0]:rows);
  }
  let body="";for await(const chunk of req)body+=chunk;const args=body?JSON.parse(body):{};
  assert.equal(args.p_institution_id,A);
  if(["cf_create_lost_report","cf_register_found_item","cf_quick_intake","cf_submit_claim"].some(f=>p.endsWith("/"+f)))assert.equal(args.p_request_key,KEY);
  if(p==="/rest/v1/rpc/cf_create_lost_report"){
   assert.equal(role,"student");if(mode==="other_details")return error(res,400,"CF422");if(mode==="rate")return error(res,400,"CF429");
   assert.equal(args.p_description,input.description);reportCreates++;return reply(res,200,R);
  }
  if(p==="/rest/v1/rpc/cf_register_found_item"){
   assert.equal(role,"staff");assert.equal(args.p_private_evidence,"mock-only-hidden");intakeCreates++;return reply(res,200,I);
  }
  if(p==="/rest/v1/rpc/cf_run_rules_match"||p==="/rest/v1/rpc/cf_report_candidates"){
   if(mode==="missing_rpc")return error(res,404,"PGRST202");
   if(mode==="sql_missing")return error(res,400,"42883");
   if(mode==="db_failure")return error(res,500,"XX000");
   if(args.p_report_id!==R)return error(res,403,"42501");
   if(p.endsWith("cf_run_rules_match")){assert.equal(role,"student");runs++;if(mode==="conflict")return error(res,409,"23505");return reply(res,200,mode==="no_match"?0:1);}
   return reply(res,200,mode==="no_match"?[]:[candidate]);
  }
  if(p.endsWith("/cf_quick_intake")){
   assert.equal(role,"staff");assert.equal(args.p_custody_confirmed,true);assert.equal(args.p_received_location_id,L);return reply(res,200,I);
  }
  if(p.endsWith("/cf_verify_deposit")){
   assert.equal(role,"staff");assert.equal(args.p_item_id,I);assert.equal(args.p_private_evidence,"mock-only-hidden");
   if(mode==="replayed")return error(res,400,"CF409");
   return reply(res,200,"available");
  }
  if(p.endsWith("/cf_submit_claim")){
   assert.equal(role,"student");assert.equal(args.p_details,claimInput.privateEvidence.details);
   assert.equal(args.p_provenance,claimInput.privateEvidence.provenance);
   return reply(res,200,C);
  }
  if(p.endsWith("/cf_claim_staff_detail")){
   assert.equal(role,"staff");assert.equal(args.p_claim_id,C);
   return reply(res,200,{id:C,reportId:R,itemId:I,status:"submitted",risk:"high",flags:[],evidence:{details:"Hidden zipper tab",context:null,provenance:null},itemEvidence:null,verification:[],custody:[]});
  }
  if(p.endsWith("/cf_review_claim")){
   assert.equal(role,"staff");assert.equal(args.p_claim_id,C);
   if(mode==="verification_required")return error(res,400,"CF409");
   return reply(res,200,"approved");
  }
  if(p.endsWith("/cf_reopen_claim")){
   assert.equal(role,"staff");assert.equal(args.p_claim_id,C);return mode==="replayed"?error(res,400,"CF409"):reply(res,200,"submitted");
  }
  if(p.endsWith("/cf_pickup_preview")){
   assert.equal(role,"staff");assert.equal(args.p_token,token);return mode==="replayed"?error(res,400,"CF409"):reply(res,200,preview);
  }
  if(p.endsWith("/cf_issue_pickup")){
   assert.equal(role,"student");return reply(res,200,{token,expires_at:occurredAt});
  }
  if(p.endsWith("/cf_redeem_pickup")){
   assert.equal(role,"staff");assert.equal(args.p_token,token);assert.equal(args.p_identity_checked,true);
   if(mode==="db_failure")return error(res,500,"XX000");
   if(mode==="malformed_receipt")return reply(res,200,{claim_id:C,returned_at:null});
   if(mode==="replayed")return error(res,400,"CF409");
   return reply(res,200,receipt);
  }
  if(p.endsWith("/cf_close_report")){
   assert.equal(role,"student");return reply(res,200,"closed");
  }
  if(p.endsWith("/cf_recovery_analytics")){
   assert.equal(role,"staff");return reply(res,200,{openReports:1,pendingClaims:2,awaitingPickup:0,recoveries:0,medianRecoverySeconds:null});
  }
  if(p.endsWith("/cf_dismiss_matches")){assert.equal(role,"student");assert.deepEqual(args.p_candidate_ids,[C]);return mode==="replayed"?error(res,400,"CF409"):reply(res,200,1);}
  if(p.endsWith("/cf_restore_matches")){assert.equal(role,"student");assert.deepEqual(Object.keys(args).sort(),["p_institution_id","p_report_id"]);return reply(res,200,1);}
  if(p.endsWith("/cf_tips_seen")||p.endsWith("/cf_mark_tips_seen")){assert.equal(role,"student");assert.deepEqual(args,{p_institution_id:A});return mode==="db_failure"?error(res,500,"XX000"):reply(res,200,p.endsWith("/cf_mark_tips_seen"));}
  if(p.endsWith("/cf_match_notes")){assert.equal(role,"student");return reply(res,200,{dismissed:1,claimed:[{reportId:R,status:"rejected"}]});}
  if(p.endsWith("/cf_claim_history")){
   assert.equal(role,"staff");assert.equal(args.p_limit,26);historyAsked=args;
   return reply(res,200,Array.from({length:mode==="full_page"?26:1},()=>({id:C,report_id:R,tag:"018",status:"rejected",risk:"high",submitted_at:occurredAt,updated_at:occurredAt,reason:"evidence_mismatch",item_id:I,item_description:"Silver headphones",item_category:"electronics",item_reference:"CF-0123456789",item_status:"available",...(mode==="leaky"?{evidence:"mock-only-hidden"}:{})})));
  }
  if(p.endsWith("/cf_claim_timeline")){assert.equal(role,"staff");assert.equal(args.p_claim_id,C);return reply(res,200,[{at:occurredAt,kind:"checks_verified",by_student:false,by_you:true,actor_email:"staff@example.test",reason:null,stage:1}]);}
  if(p.endsWith("/cf_recovery_period")){assert.equal(role,"staff");assert.equal(args.p_to,null);periodFrom=args.p_from;return reply(res,200,{logged:2,returned:1,medianReturnSeconds:3600,placeUnknown:0,places:[{name:"Library",count:2}]});}
  throw Error("unexpected mock route "+p);
 }catch(e){badRequests.push(String(e));return error(res,500,"MOCK_FAILURE");}
});
await new Promise(resolve=>mock.listen(0,"127.0.0.1",resolve));
const mockUrl="http://127.0.0.1:"+mock.address().port, APP_PORT=3201, base="http://127.0.0.1:"+APP_PORT;
const app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(APP_PORT)],{env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:mockUrl,NEXT_PUBLIC_SUPABASE_ANON_KEY:"mock-anon-not-a-real-key",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",d=>log+=d);app.stderr.on("data",d=>log+=d);
let checks=0;
try{
 let ready=false;for(let i=0;i<60;i++){try{await fetch(base+"/api/me");ready=true;break;}catch{await delay(150);}}assert.ok(ready,"local Next app not ready");
 const q="?institutionId="+A, path="/api/reports/"+R+"/matches";
 const call=async(label,route,actor,expected,body,inspect,key=KEY)=>{
  const headers={...(actor?{cookie:cookie(actor)}:{}),...(body?{"content-type":"application/json"}:{}),...(body&&key?{"idempotency-key":key}:{})};
  const res=await fetch(base+route,{headers,...(body?{method:"POST",body:JSON.stringify(body)}:{})});
  const payload=await res.json();assert.equal(res.status,expected,label+" "+JSON.stringify(payload));
  assert.match(res.headers.get("cache-control")??"",/no-store/);
  assert.equal(Object.keys(payload).sort().join(","),"data,error");
  if(expected>=400){assert.equal(payload.data,null);assert.ok(!JSON.stringify(payload).includes("Synthetic provider failure"));assert.ok(!JSON.stringify(payload).includes("mock hidden detail"));}
  else {assert.equal(payload.error,null);assert.ok(!JSON.stringify(payload).includes("mock-only-hidden"));}
  inspect?.(payload);checks++;console.log("PASS",label,expected);
 };
 await call("anonymous denied","/api/me",null,401,undefined,p=>assert.equal(p.error.code,"UNAUTHENTICATED"));
 await call("student identity","/api/me",S,200,undefined,p=>assert.equal(p.data.memberships[0].role,"student"));
 await call("staff identity","/api/me",F,200,undefined,p=>assert.equal(p.data.memberships[0].role,"staff"));
 await call("student locations","/api/locations"+q,S,200,undefined,p=>assert.deepEqual(p.data,[{id:L,name:"Library"}]));
 await call("staff locations","/api/locations"+q,F,200);
 await call("other campus denied","/api/locations?institutionId="+B,S,403);
 await call("report create","/api/reports",S,201,input,p=>assert.equal(p.data.id,R));
 for(const [name,at] of [["tomorrow",Date.now()+864e5],["in an hour",Date.now()+36e5]]){
  await call("lost item "+name+" refused","/api/reports",S,400,{...input,occurredAt:new Date(at).toISOString()},p=>assert.equal(p.error.code,"INVALID_INPUT"));
  await call("found item "+name+" refused","/api/inventory",F,400,{...input,occurredAt:new Date(at).toISOString(),privateEvidence:"mock-only-hidden"},p=>assert.equal(p.error.code,"INVALID_INPUT"));
 }
 await call("six-digit year refused","/api/reports",S,400,{...input,occurredAt:"+202622-12-20T10:00:00Z"});
 await call("reports list","/api/reports"+q,S,200,undefined,p=>assert.deepEqual(p.data,[report]));
 await call("report detail","/api/reports/"+R+q,S,200,undefined,p=>assert.deepEqual(p.data,report));
 await call("missing report","/api/reports/"+I+q,S,404);
 await call("staff cannot submit lost report","/api/reports",F,403,input);
 await call("staff inventory create","/api/inventory",F,201,{...input,privateEvidence:"mock-only-hidden"},p=>assert.deepEqual(p.data,item));
 await call("staff inventory list","/api/inventory"+q,F,200,undefined,p=>assert.deepEqual(p.data,[item]));
 await call("student inventory denied","/api/inventory"+q,S,403);
 await call("student intake denied","/api/inventory",S,403,{...input,privateEvidence:"mock-only-hidden"});
 await call("saved matches read",path+q,S,200,undefined,p=>{assert.equal(p.data[0].id,C);assert.equal(p.data[0].score,0.83);assert.equal(p.data[0].locationLabel,"Library");assert.equal(runs,0);});
 await call("staff saved matches read",path+q,F,200);
 await call("explicit run",path,S,200,{institutionId:A},p=>{assert.equal(p.data.state,"matched");assert.equal(p.data.method,"rules_only");assert.equal(runs,1);});
 await call("staff run denied",path,F,403,{institutionId:A});
 await call("other report denied","/api/reports/"+I+"/matches"+q,S,403);
 mode="no_match";await call("explicit no match",path,S,200,{institutionId:A},p=>assert.deepEqual(p.data,{state:"no_match",method:"rules_only",version:"rules-v2",candidates:[]}));
 mode="missing_rpc";await call("missing RPC GET",path+q,S,503,undefined,p=>assert.equal(p.error.code,"NOT_CONFIGURED"));
 await call("missing RPC POST",path,S,503,{institutionId:A},p=>assert.equal(p.error.code,"NOT_CONFIGURED"));
 mode="sql_missing";await call("missing SQL function",path,S,503,{institutionId:A},p=>assert.equal(p.error.code,"NOT_CONFIGURED"));
 mode="db_failure";await call("database failure",path,S,500,{institutionId:A},p=>assert.equal(p.error.code,"INTERNAL"));
 mode="conflict";await call("existing claim conflict",path,S,409,{institutionId:A},p=>assert.equal(p.error.code,"CONFLICT"));
 mode="rate";await call("report-rate limit","/api/reports",S,429,input,p=>assert.equal(p.error.code,"RATE_LIMITED"));
 mode="other_details";await call("key already used for other details","/api/reports",S,409,input,p=>assert.equal(p.error.code,"ALREADY_SAVED"));
 mode="normal";for(const [route,actor,body] of [["/api/reports",S,input],["/api/inventory",F,{...input,privateEvidence:"mock-only-hidden"}],["/api/inventory/quick-intake",F,{institutionId:A,category:"bags",receivedLocationId:L,custodyConfirmed:true}],["/api/recovery/claims",S,claimInput]])for(const key of ["","not-a-key"])
  await call("nothing is saved without a key: "+route,route,actor,400,body,p=>assert.equal(p.error.code,"INVALID_INPUT"),key);
 mode="membership_failure";await call("membership failure","/api/locations"+q,S,500);
 mode="read_failure";await call("inventory database fault","/api/inventory"+q,F,500);
 mode="normal";
 const claims="/api/recovery/claims", detail=claims+"/"+C, action=detail+"/actions", pickup="/api/recovery/pickup/redeem";
 const redemption={institutionId:A,token,identityChecked:true};
 await call("student claim list",claims+q,S,200,undefined,p=>assert.deepEqual(p.data,[claim]));
 await call("submit private claim",claims,S,201,claimInput,p=>assert.deepEqual(p.data,{id:C,status:"submitted"}));
 await call("staff cannot submit a claim",claims,F,403,claimInput);
 await call("AI cannot inject approval in a claim",claims,S,400,{...claimInput,status:"approved",aiScore:1});
 await call("student cannot read private claim detail",detail+q,S,403);
 await call("staff scoped private claim detail",detail+q,F,200,undefined,p=>assert.equal(p.data.evidence.details,"Hidden zipper tab"));
 await call("staff claim list carries no private proof",claims+"/queue"+q,F,200,undefined,p=>{assert.deepEqual(p.data.map(({id,item,competing})=>[id,item.id,competing]),[[C,I,0],[C,I,0]].slice(0,p.data.length));assert.ok(p.data.length);assert.ok(!/zipper|evidence|custody|verification/i.test(JSON.stringify(p)));});
 await call("student cannot read the staff claim list",claims+"/queue"+q,S,403);
 await call("other campus cannot read the staff claim list",claims+"/queue?institutionId="+B,F,403);
 await call("staff opens one item","/api/inventory/"+I+q,F,200,undefined,p=>assert.equal(p.data.id,I));
 await call("student cannot open an item","/api/inventory/"+I+q,S,403);
 await call("missing item","/api/inventory/"+R+q,F,404,undefined,p=>assert.equal(p.error.code,"NOT_FOUND"));
 await call("staff reopens a rejected claim",action,F,200,{institutionId:A,action:"reopen"},p=>assert.equal(p.data.status,"submitted"));
 await call("student cannot reopen a claim",action,S,403,{institutionId:A,action:"reopen"});
 const look="/api/recovery/pickup/preview";
 await call("staff sees what a pass releases",look,F,200,{institutionId:A,token},p=>assert.deepEqual(p.data,preview));
 await call("student cannot preview a pass",look,S,403,{institutionId:A,token});
 await call("preview needs a whole code",look,F,400,{institutionId:A,token:"7"});
 mode="replayed";await call("dead pass shows nothing",look,F,409,{institutionId:A,token});
 await call("a claim that moved on can't be reopened",action,F,409,{institutionId:A,action:"reopen"});mode="normal";
 await call("other institution cannot fetch private claim",detail+"?institutionId="+B,F,403);
 await call("student cannot approve",action,S,403,{institutionId:A,action:"approve",checks:["details_match"]});
 await call("AI output cannot supply privileged action fields",action,F,400,{institutionId:A,action:"approve",checks:["details_match"],aiConfidence:1});
 mode="verification_required";
 await call("deterministic review conflict",action,F,409,{institutionId:A,action:"approve",checks:["details_match"]});
 mode="normal";
 await call("staff confirms ownership",action,F,200,{institutionId:A,action:"approve",checks:["details_match","context_match","provenance_verified"]});
 await call("owner receives pickup token",action,S,201,{institutionId:A,action:"issue_pickup"},p=>assert.equal(p.data.token,token));
 await call("staff cannot mint an owner's token",action,F,403,{institutionId:A,action:"issue_pickup"});
 await call("identity confirmation required",pickup,F,400,{...redemption,identityChecked:false});
 await call("student cannot redeem",pickup,S,403,redemption);
 mode="db_failure";await call("database failure gives no recovery receipt",pickup,F,500,redemption);
 mode="malformed_receipt";await call("incomplete receipt does not confirm recovery",pickup,F,503,redemption);
 mode="normal";await call("staff receives a committed receipt",pickup,F,200,redemption,p=>assert.deepEqual(p.data,receipt));
 mode="replayed";await call("replay gives conflict and no receipt",pickup,F,409,redemption);
 mode="normal";await call("owner closes open report","/api/reports/"+R+"/close",S,200,{institutionId:A});
 await call("staff recovery analytics","/api/recovery/analytics"+q,F,200,undefined,p=>assert.equal(p.data.recoveries,0));
 await call("student analytics denied","/api/recovery/analytics"+q,S,403);
 const rule="/api/reports/"+R+"/dismissals", dismissal={institutionId:A,action:"dismiss",candidateIds:[C]};
 await call("student rules out a match",rule,S,200,dismissal,p=>assert.deepEqual(p.data,{count:1}));
 await call("student brings matches back",rule,S,200,{institutionId:A,action:"restore"},p=>assert.deepEqual(p.data,{count:1}));
 mode="replayed";await call("replaced suggestions can't be ruled out",rule,S,409,dismissal);mode="normal";
 await call("staff cannot rule out for a student",rule,F,403,dismissal);
 await call("signed out cannot rule out",rule,null,401,dismissal);
 await call("other campus cannot rule out",rule,S,403,{...dismissal,institutionId:B});
 await call("no more than three at once",rule,S,400,{...dismissal,candidateIds:[C,R,I,L]});
 await call("restore takes no ids",rule,S,400,{...dismissal,action:"restore"});
 const notes="/api/reports/"+R+"/match-notes";
 await call("student sees why matches are missing",notes+q,S,200,undefined,p=>assert.deepEqual(p.data,{dismissed:1,claimed:[{reportId:R,status:"rejected"}]}));
 await call("staff cannot read a student's match notes",notes+q,F,403);
 await call("signed out cannot read match notes",notes+q,null,401);
 const tips="/api/tips";
 await call("student hasn't seen the tips",tips+q,S,200,undefined,p=>assert.deepEqual(p.data,{seen:false}));
 await call("student closes the tips",tips,S,200,{institutionId:A},p=>assert.deepEqual(p.data,{seen:true}));
 mode="db_failure";await call("a failed read says nothing about the tips",tips+q,S,500);mode="normal";
 await call("tips take nothing else",tips,S,400,{institutionId:A,photo:"mock"});
 await call("staff have no tips",tips+q,F,403);await call("staff cannot close the tips",tips,F,403,{institutionId:A});
 await call("signed out has no tips",tips+q,null,401);await call("other campus has no tips",tips,S,403,{institutionId:B});
 const past=claims+"/history";
 await call("staff claim history",past+q+"&status=rejected&status=withdrawn&search=%20CF-0123456789%20",F,200,undefined,p=>{assert.equal(p.data.claims[0].tag,"018");assert.equal(p.data.more,false);assert.deepEqual([historyAsked.p_statuses,historyAsked.p_search,historyAsked.p_before_at],[["rejected","withdrawn"],"CF-0123456789",null]);});
 mode="full_page";await call("a full page says there is more",past+q+"&beforeAt="+encodeURIComponent(occurredAt)+"&beforeId="+C,F,200,undefined,p=>{assert.equal(p.data.claims.length,25);assert.equal(p.data.more,true);assert.deepEqual([historyAsked.p_before_at,historyAsked.p_before_id,historyAsked.p_statuses],[occurredAt,C,null]);});
 mode="leaky";await call("history with private proof is withheld",past+q,F,503);mode="normal";
 for(const [why,extra] of [["an unknown status","&status=stolen"],["half a position","&beforeId="+C],["a long search","&search="+"x".repeat(101)]])await call("history refuses "+why,past+q+extra,F,400);
 for(const [what,route] of [["claim history",past],["case timeline",detail+"/timeline"],["period analytics","/api/recovery/analytics/period"]]){
  await call("student denied: "+what,route+q,S,403);await call("signed out denied: "+what,route+q,null,401);await call("other campus denied: "+what,route+"?institutionId="+B,F,403);
 }
 await call("case timeline names the check and the person",detail+"/timeline"+q,F,200,undefined,p=>assert.deepEqual([p.data[0].kind,p.data[0].actor_email,p.data[0].stage],["checks_verified","staff@example.test",1]));
 await call("period analytics","/api/recovery/analytics/period"+q+"&from="+encodeURIComponent("2026-12-20T00:00:00-07:00"),F,200,undefined,p=>{assert.equal(p.data.returned,1);assert.equal(periodFrom,"2026-12-20T00:00:00-07:00");});
 await call("all-time analytics","/api/recovery/analytics/period"+q,F,200,undefined,()=>assert.equal(periodFrom,null));
 await call("period needs a real moment","/api/recovery/analytics/period"+q+"&from=yesterday",F,400);
 const deposit={institutionId:A,category:"bags",receivedLocationId:L,custodyConfirmed:true};
 const verification={institutionId:A,description:"Canvas satchel",privateEvidence:"mock-only-hidden",storageLocation:"Shelf B"};
 await call("quick intake with minimal fields","/api/inventory/quick-intake",F,201,deposit,p=>assert.equal(p.data.reference,"CF-0123456789"));
 await call("student cannot use quick intake","/api/inventory/quick-intake",S,403,deposit);
 await call("quick intake requires sign-in","/api/inventory/quick-intake",null,401,deposit);
 await call("quick intake requires custody","/api/inventory/quick-intake",F,400,{...deposit,custodyConfirmed:false});
 await call("quick intake cannot set a status","/api/inventory/quick-intake",F,400,{...deposit,status:"available"});
 await call("deposit verification","/api/inventory/"+I+"/verify",F,200,verification,p=>assert.deepEqual(p.data,{status:"available"}));
 mode="replayed";await call("deposit verified once","/api/inventory/"+I+"/verify",F,409,verification);mode="normal";
 await call("student cannot verify a deposit","/api/inventory/"+I+"/verify",S,403,verification);
 await call("inventory status filter is validated","/api/inventory"+q+"&status=stolen",F,400);
 // Sign-in, through the real form and with redirects read one at a time.
 const page=async(label,route,actor,status,location,text)=>{
  const res=await fetch(base+route,{redirect:"manual",headers:actor?{cookie:cookie(actor)}:{}});const html=await res.text();
  assert.equal(res.status,status,label);if(location)assert.equal(new URL(res.headers.get("location"),base).pathname,location,label);
  if(text)assert.ok(html.includes(text),label);checks++;console.log("PASS",label,status);
 };
 const signIn=async(label,email,password,expected)=>{
  const html=await (await fetch(base+"/auth/sign-in")).text(), form=new FormData();
  for(const [tag] of html.matchAll(/<input type="hidden"[^>]*>/g)){const name=tag.match(/name="([^"]*)"/)?.[1];if(name)form.set(name,tag.match(/value="([^"]*)"/)?.[1].replaceAll("&quot;",'"')??"");}
  form.set("email",email);form.set("password",password);
  let res=await fetch(base+"/auth/sign-in",{method:"POST",body:form,redirect:"manual",headers:{origin:base}});
  const jar=res.headers.getSetCookie().map(c=>c.split(";")[0]).join("; "), trail=[];
  while(res.headers.has("location")&&trail.length<5){const next=new URL(res.headers.get("location"),base);trail.push(next.pathname+next.search);res=await fetch(next,{redirect:"manual",headers:jar?{cookie:jar}:{}});}
  assert.equal(res.status,200,label);assert.equal(trail.at(-1),expected,label+" "+trail.join(" > "));checks++;console.log("PASS",label,trail.join(" > "));
 };
 await signIn("student sign-in opens the student dashboard","student@example.test","mock-password","/student");
 await signIn("staff sign-in opens the staff dashboard","staff@example.test","mock-password","/staff");
 await signIn("wrong password stays on sign-in","staff@example.test","wrong","/auth/sign-in?error=failed");
 await page("wrong address offers a way back","/student/nothing-here",S,404,null,"Go to my home page");
 await page("session page sends a student on","/auth/session",S,307,"/student");
 await page("session page sends staff on","/auth/session",F,307,"/staff");
 await page("session page without a session","/auth/session",null,307,"/auth/sign-in");
 await page("failed sign-out keeps its warning","/auth/session?error=signout",S,200,null,"Sign-out was not confirmed");
 mode="no_membership";await page("account without a campus","/auth/session",S,200,null,"No campus access");
 mode="other_details";await call("key already used for other details","/api/reports",S,409,input,p=>assert.equal(p.error.code,"ALREADY_SAVED"));
 mode="normal";for(const [route,actor,body] of [["/api/reports",S,input],["/api/inventory",F,{...input,privateEvidence:"mock-only-hidden"}],["/api/inventory/quick-intake",F,{institutionId:A,category:"bags",receivedLocationId:L,custodyConfirmed:true}],["/api/recovery/claims",S,claimInput]])for(const key of ["","not-a-key"])
  await call("nothing is saved without a key: "+route,route,actor,400,body,p=>assert.equal(p.error.code,"INVALID_INPUT"),key);
 mode="membership_failure";await page("membership check fault","/auth/session",S,200,null,"We couldn’t check your access");mode="normal";
 await page("campus-wide matches are hidden until they exist","/staff/matches",F,307,"/staff");
 await page("campus-wide history is hidden until it exists","/staff/history",F,307,"/staff");
 await page("staff can open one found item","/staff/items/"+I,F,200,null,"Found items");
 await page("a student cannot open a found item page","/staff/items/"+I,S,200,null,"have access to this area");
 // An outage of the sign-in service is never reported as a wrong password or a lost session.
 mode="auth_busy";await signIn("too many sign-ins","staff@example.test","mock-password","/auth/sign-in?error=busy");
 for(mode of ["auth_down","auth_hangs"]){
  const started=Date.now();
  await call(mode+" is not a lost session","/api/me",S,503,undefined,p=>assert.equal(p.error.code,"UNAVAILABLE"));
  await page(mode+" keeps the person on the page","/student",S,200,null,"temporarily unavailable");
  await signIn(mode+" at sign-in","staff@example.test","mock-password","/auth/sign-in?error=unavailable");
  assert.ok(Date.now()-started<60_000,mode+" took too long");console.log(mode,"answered in",Date.now()-started,"ms for three requests");
 }
 mode="normal";
 assert.equal(reportCreates,1);assert.equal(intakeCreates,1);assert.deepEqual(badRequests,[]);
 console.log(checks+" mock authenticated HTTP checks passed; mock accounts only, no hosted SQL.");
}catch(e){console.error(log.slice(-4000));console.error(badRequests);throw e;}
finally{app.kill();mock.closeAllConnections();await new Promise(resolve=>mock.close(resolve));}
