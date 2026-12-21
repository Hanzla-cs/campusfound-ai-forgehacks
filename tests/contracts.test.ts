import assert from "node:assert/strict";
import {test} from "node:test";
import {LostReportInput,FoundItemInput,Candidate,MatchInput,LocationList,RulesMatchRequest,RulesMatchResult,CandidateList} from "../src/types/contracts";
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

test("locations contract is safe and accepts a genuinely empty campus",()=>{
 const item={id:valid.institutionId,name:"Library"};
 assert.equal(LocationList.safeParse([item]).success,true);
 assert.equal(LocationList.safeParse([]).success,true);
 assert.equal(LocationList.safeParse([{...item,institution_id:valid.institutionId}]).success,false);
});
test("matching run accepts only institutionId; no client score or owner",()=>{
 assert.equal(RulesMatchRequest.safeParse({institutionId:valid.institutionId}).success,true);
 for(const patch of [{score:1},{reportId:valid.institutionId},{ownerId:valid.institutionId},{institutionId:"invalid"}])
  assert.equal(RulesMatchRequest.safeParse({institutionId:valid.institutionId,...patch}).success,false);
});
const rulesCandidate={id:valid.institutionId,rank:1,score:0.83,description:"Silver headset",category:"electronics",color:null,locationLabel:"Library",reasons:["Same category"],method:"rules_only",version:"rules-v1"};
test("rules match run distinguishes matched from no_match and rejects fake AI",()=>{
 const base={method:"rules_only",version:"rules-v1"};
 assert.equal(RulesMatchResult.safeParse({...base,state:"matched",candidates:[rulesCandidate]}).success,true);
 assert.equal(RulesMatchResult.safeParse({...base,state:"no_match",candidates:[]}).success,true);
 for(const bad of [{...base,state:"matched",candidates:[]},{...base,state:"no_match",candidates:[rulesCandidate]},{...base,state:"matched",candidates:[{...rulesCandidate,method:"multimodal"}]},{...base,state:"unavailable",candidates:[]},{...base,state:"matched",candidates:[{...rulesCandidate,privateEvidence:"hidden"}]}])
  assert.equal(RulesMatchResult.safeParse(bad).success,false);
});
test("candidate read enforces at most three and no private fields",()=>{
 assert.equal(CandidateList.safeParse([rulesCandidate]).success,true);
 assert.equal(CandidateList.safeParse(Array(4).fill(rulesCandidate)).success,false);
 assert.equal(CandidateList.safeParse([{...rulesCandidate,custodyNote:"private"}]).success,false);
});
