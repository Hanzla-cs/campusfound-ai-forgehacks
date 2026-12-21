// Run against local app ONLY, started with no Supabase configuration.
// These are HTTP validation/error tests, not authenticated integration tests.
import assert from "node:assert/strict";
const base="http://127.0.0.1:3199";
const A="11111111-1111-4111-8111-111111111111", R="33333333-3333-4333-8333-333333333333";
const q="?institutionId="+A, report={institutionId:A,category:"electronics",description:"Silver headphones",occurredAt:"2026-12-20T16:00:00Z",locationId:null};
const post=(body,origin)=>({method:"POST",headers:{"content-type":"application/json",...(origin?{origin}:{})},body:JSON.stringify(body)});
const cases=[
 ["/api/me",undefined,503,"NOT_CONFIGURED"],
 ["/api/locations"+q,undefined,503,"NOT_CONFIGURED"],
 ["/api/locations?institutionId=invalid",undefined,400,"INVALID_INPUT"],
 ["/api/reports"+q,undefined,503,"NOT_CONFIGURED"],
 ["/api/reports",post(report),503,"NOT_CONFIGURED"],
 ["/api/reports",post({...report,ownerId:R}),400,"INVALID_INPUT"],
 ["/api/reports",post(report,"https://example.invalid"),403,"FORBIDDEN"],
 ["/api/reports/"+R+q,undefined,503,"NOT_CONFIGURED"],
 ["/api/reports/invalid"+q,undefined,400,"INVALID_INPUT"],
 ["/api/inventory"+q,undefined,503,"NOT_CONFIGURED"],
 ["/api/inventory",post(report),400,"INVALID_INPUT"],
 ["/api/inventory",post({...report,privateEvidence:"Synthetic hidden mark"}),503,"NOT_CONFIGURED"],
 ["/api/reports/"+R+"/matches"+q,undefined,503,"NOT_CONFIGURED"],
 ["/api/reports/"+R+"/matches",post({institutionId:A}),503,"NOT_CONFIGURED"],
 ["/api/reports/"+R+"/matches",post({institutionId:A,score:1}),400,"INVALID_INPUT"],
 ["/api/reports/invalid/matches"+q,undefined,400,"INVALID_INPUT"]
];
for(const [path,init,status,code] of cases){
 const res=await fetch(base+path,init);
 assert.equal(res.status,status,path);
 assert.match(res.headers.get("content-type")??"",/application\/json/);
 assert.match(res.headers.get("cache-control")??"",/no-store/);
 const value=await res.json();
 assert.equal(value.data,null);
 assert.equal(value.error.code,code,path);
 assert.equal(Object.keys(value).sort().join(","),"data,error");
 console.log("PASS",init?.method??"GET",path.split("?")[0],status,code);
}
console.log(cases.length+" HTTP checks passed (no real credentials or hosted calls).");
