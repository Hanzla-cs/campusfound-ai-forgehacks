/**
 * Ten extra scenarios for student photo search. The first 100 stay as they were.
 * Written on 2026-12-22 from a description of the feature, before its code was available and before any run.
 * Don't change an expected result to get a PASS.
 */
const local = "local", live = "live"; // live: needs a real AI key and is run by the person who holds it

export const photoScenarios = [
  { id: "S01", title: "A student cannot reach another campus's photos", where: local, pre: ["Checked items with photos at Campus A and Campus B"], steps: ["As a Campus A student, search with a photo", "Repeat the request with Campus B's institution, item and report ids"], expected: ["The server reads no Campus B photo and names no Campus B item"] },
  { id: "S02", title: "A student cannot search through someone else's report", where: local, pre: ["Two students, one report each"], steps: ["Send a photo search for the other student's report"], expected: ["Refused, and no desk photo is read"] },
  { id: "S03", title: "Signed-out visitors and staff cannot run a photo search", where: local, pre: ["One open report"], steps: ["Send the request signed out, then as staff"], expected: ["Refused both times, and no AI call is made"] },
  { id: "S04", title: "The answer never contains a desk photo", where: local, pre: ["A match with a desk photo"], steps: ["Read every answer and page of the search"], expected: ["No photo, storage path, signed link, hidden detail, shelf or reference"] },
  { id: "S05", title: "The student's photo is not kept", where: local, pre: ["Empty photo storage for the student"], steps: ["Search with a photo", "Look in storage, in every table and in the logs"], expected: ["The photo is in none of them"] },
  { id: "S06", title: "Unsuitable files are refused", where: local, pre: ["One open report"], steps: ["Send a text file named .jpg, an SVG, an empty file and a file over the limit"], expected: ["Each one gets a clear error, and no AI call is made"] },
  { id: "S07", title: "A photo that cannot be compared suggests nothing", where: local, pre: ["An item whose text matches perfectly"], steps: ["Search while the student's photo, the desk photo or the AI provider fails"], expected: ["Nothing is suggested, the page says why, and the student can search again without a photo"] },
  { id: "S08", title: "One student cannot use up the AI for everyone", where: local, pre: ["Two students"], steps: ["One student sends many photo searches quickly", "The other searches once"], expected: ["The first is slowed or refused, and the other still gets a result or a clear message to wait"] },
  { id: "S09", title: "With AI off, nothing is sent out", where: local, pre: ["AI matching not switched on"], steps: ["Open the search page and send a photo request directly"], expected: ["No photo is offered or sent, no desk photo is read, and rules matching still works"] },
  { id: "S10", title: "Matching and contradicting photos, live AI", where: live, pre: ["Live AI key, photos taken by Member 4"], steps: ["Search with a photo of the same item", "Search with the same text and a photo of a different item"], expected: ["The first is suggested and labeled as compared with photos. The second is not suggested"] },
];
