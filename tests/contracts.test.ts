import assert from "node:assert/strict";
import {test} from "node:test";
import {LostReportInput,FoundItemInput,Candidate,MatchInput} from "../src/types/contracts";
const valid={institutionId:"11111111-1111-4111-8111-111111111111",category:"electronics",description:"Silver headphones",occurredAt:"2026-12-20T16:00:00Z"};
test("valid report accepted",()=>assert.equal(LostReportInput.safeParse(valid).success,true));
test("unknown role/owner/status cannot enter report contract",()=>assert.equal(LostReportInput.safeParse({...valid,ownerId:"other",role:"staff",status:"resolved"}).success,false));
test("invalid UUID/category/time and oversized description rejected",()=>{for(const patch of [{institutionId:"x"},{category:"unknown"},{occurredAt:"yesterday"},{description:"x".repeat(501)}])assert.equal(LostReportInput.safeParse({...valid,...patch}).success,false);});
test("found intake requires confidential evidence",()=>assert.equal(FoundItemInput.safeParse(valid).success,false));
test("found intake with private evidence validated",()=>assert.equal(FoundItemInput.safeParse({...valid,privateEvidence:"Fictional scratch under hinge"}).success,true));
test("AI contract rejects identity and hidden evidence",()=>assert.equal(MatchInput.safeParse({...valid,color:null,locationId:null,imageRef:null,occurredAt:valid.occurredAt,privateEvidence:"hidden",userId:"student"}).success,false));
test("candidate scores/rank bounded and unknown evidence rejected",()=>{
 const ok={id:valid.institutionId,rank:1,score:.8,description:"Silver headset",category:"electronics",color:null,locationLabel:null,reasons:["similar description"],method:"semantic",version:"v1"};
 assert.equal(Candidate.safeParse(ok).success,true);
 for(const patch of [{score:1.1},{rank:4},{privateEvidence:"hidden"},{method:"invented"}])assert.equal(Candidate.safeParse({...ok,...patch}).success,false);
});
