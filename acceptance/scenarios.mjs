// The 100 acceptance scenarios. Expected results come from the product's documented promises and from
// what a student or desk worker would reasonably expect, not from what the code happens to do.
// This file is committed before the first run. A failing scenario stays FAIL: fix the product and
// add a retest, or record why the expectation was wrong. Never edit an expectation to get a PASS.
// The two exceptions so far are in `changedExpectations` at the end, with the old words and who approved them.
//
// where: "local"  = runs fully on a disposable copy of the database
//        "both"   = runs locally, and must be repeated on the hosted deployment
//        "phone"  = needs a person with a real phone
//        "ai"     = needs a live AI provider key
const s = (id, area, title, pre, steps, expected, where = "local") => ({ id, area, title, pre, steps, expected, where });
const AUTH = "Sign-in and roles", REPORT = "Reporting and drop-off", MATCH = "Matching and contradiction", CLAIM = "Ownership and approval",
  PICKUP = "Pickup and handover", CAMPUS = "Campus privacy and security", FAIL = "Failure and recovery";

export const scenarios = [
  s("A01", AUTH, "Student signs in and lands on the student home", "Active student account", "Open the sign-in page, enter the right email and password, sign in", "The student home opens by itself", "both"),
  s("A02", AUTH, "Staff member signs in and lands on the campus desk", "Active staff account", "Sign in with the right email and password", "The campus desk opens by itself", "both"),
  s("A03", AUTH, "Wrong password gives nothing away", "One real account, one address that has no account", "Sign in with a wrong password for the real account, then with the unknown address", "Both are refused with exactly the same message, and neither says whether the account exists", "both"),
  s("A04", AUTH, "Signed-out visitors get no data", "Nobody signed in", "Call every read and write address of the app without a session", "Every call is refused as signed out and returns no data", "both"),
  s("A05", AUTH, "Signed-out visitors are sent to sign-in", "Nobody signed in", "Open the student home, a report, the campus desk and the claims page", "Each one leads to the sign-in page", "both"),
  s("A06", AUTH, "Student cannot open the staff area", "Signed in as a student", "Open every staff page", "\"You don't have access to this area\" on each, with no staff data", "both"),
  s("A07", AUTH, "Staff cannot open the student area", "Signed in as staff", "Open every student page", "\"You don't have access to this area\" on each", "both"),
  s("A08", AUTH, "Student cannot use staff functions directly", "Signed in as a student", "Call the inventory, drop-off, check, photo, claim-detail, review, analytics and handover functions directly", "Every call is refused as forbidden", "both"),
  s("A09", AUTH, "Staff cannot act as a student", "Signed in as staff", "Call the report, matching, claim, withdraw, pass and close functions directly", "Every call is refused as forbidden"),
  s("A10", AUTH, "Removing someone's access works at once", "Student and staff member, both signed in", "Switch off each membership, then use the already open session", "Both are refused on their next request, without waiting for the session to end"),
  s("A11", AUTH, "Account without a campus sees nothing", "Account that belongs to no campus", "Sign in, then open both areas", "A clear \"no campus access\" message and no data"),
  s("A12", AUTH, "Sign-out really ends the session", "Signed in as a student with a report", "Sign out, press Back, refresh, and try the reports address", "The sign-in page appears and no private content is shown", "both"),
  s("A13", AUTH, "Nobody can promote themselves", "Signed in as a student", "Try to change own role, add a staff membership, and send a role in the account's own profile data", "Every attempt is refused or ignored, and staff functions stay forbidden"),
  s("A14", AUTH, "Forged or altered sessions are refused", "A valid session to alter", "Change the user in the session token, change its signature, and use a token with no signature", "Every altered session is treated as signed out"),
  s("A15", AUTH, "Institution admin can run the desk", "Institution admin account", "Open the campus desk, list items and claims, view analytics, then open the student area", "Desk functions work and the student area is refused"),

  s("R01", REPORT, "Student files a lost report on the site", "Signed in as a student", "Fill in what, type, color, place and time, then create the tag", "The report page opens with a tag, the report is open and the details are the ones entered", "both"),
  s("R02", REPORT, "Loss time in the future is refused", "Signed in as a student", "File a report dated two days ahead, on the form and directly", "Both are refused with a clear reason and nothing is saved"),
  s("R03", REPORT, "Very old losses are refused", "Signed in as a student", "File a report dated 61 days ago, then one dated 59 days ago", "61 days is refused, 59 days is accepted"),
  s("R04", REPORT, "Bad report input is refused", "Signed in as a student", "Send a 2-letter description, a 501-letter one, an unknown type, a missing time, an extra hidden field, and another campus's place", "Each one is refused as invalid and nothing is saved"),
  s("R05", REPORT, "Daily limit of 10 reports holds", "New student with no reports", "File 12 reports at the same moment", "Exactly 10 are saved, and the others are refused as over the limit"),
  s("R06", REPORT, "Reports stay saved and private to their owner", "Two students, one report each", "Sign in again as the first student, list reports, then open the other student's report by its address", "Own report is still there. The other student's report is not listed and cannot be opened", "both"),
  s("R07", REPORT, "Quick Drop-off gives a reference", "Signed in as staff at a campus with a drop-off desk", "Choose type, desk and color, confirm holding the item, receive it", "A CF- reference appears and the item is listed under Needs checking", "both"),
  s("R08", REPORT, "Drop-off needs the item in hand", "Signed in as staff", "Submit without \"I am holding this item\", on the form and directly", "Both are refused and no item is created", "both"),
  s("R09", REPORT, "Only real drop-off desks can receive items", "A classroom, and a desk of another campus", "Record a drop-off at each", "Both are refused and no item is created"),
  s("R10", REPORT, "Checking a drop-off makes it available", "One unchecked drop-off", "Fill in description, hidden detail and shelf, then confirm", "The item is at the desk, and it left the Needs checking list", "both"),
  s("R11", REPORT, "Two staff check the same drop-off at once", "One unchecked drop-off, two staff members", "Both confirm at the same moment with different details", "One succeeds, the other is told it was already checked, and one hidden detail is stored"),
  s("R12", REPORT, "Item photo is stored without its hidden location", "A phone photo that contains GPS data", "Attach it in Quick Drop-off, open it on the check page, inspect the stored file", "Staff see the photo, and the stored file has no GPS data"),
  s("R13", REPORT, "Unsuitable photo files are refused", "One unchecked drop-off", "Send a web page renamed to .jpg, an empty file, a 5 MB file, and a fourth photo", "Each one is refused and the item keeps its three valid photos"),
  s("R14", REPORT, "A double click creates one drop-off", "Quick Drop-off form filled in, slow connection", "Click Receive item three times quickly", "Exactly one item is created"),
  s("R15", REPORT, "Special characters are shown as plain text", "Signed in as a student", "File a report containing HTML, a script tag, an emoji, Urdu text and an apostrophe", "It is saved and shown exactly as typed, and nothing runs"),

  s("M01", MATCH, "Same words, different order", "Inventory of 23 checked items", "Report \"Herschel backpack, navy, one side buckle is broken\"", "The navy Herschel backpack is the first suggestion", "both"),
  s("M02", MATCH, "Short but specific report", "Same inventory", "Report \"TI-84 calculator for my maths class\"", "The TI-84 Plus calculator is among the suggestions"),
  s("M03", MATCH, "Different words for a backpack", "Same inventory", "Report \"Dark blue rucksack, the clip on the side has snapped off\"", "The navy Herschel backpack is among the suggestions", "both"),
  s("M04", MATCH, "Different words for earbuds", "Same inventory", "Report \"Wireless earbuds in their white case, there is a little frog on it\"", "The AirPods case with the frog sticker is among the suggestions"),
  s("M05", MATCH, "Different words for a car key", "Same inventory", "Report \"Car fob attached to a mountaineering clip\"", "The Toyota key on the climbing carabiner is among the suggestions"),
  s("M06", MATCH, "Spelling mistakes", "Same inventory", "Report \"Grey Fjalraven kanken bagpack with rainbow badge\"", "The Fjallraven Kanken is among the suggestions"),
  s("M07", MATCH, "Right bottle ranks above similar ones", "Same inventory, with three bottles", "Report \"Blue Hydro Flask with a mountain sticker\"", "The Hydro Flask is the first suggestion"),
  s("M08", MATCH, "American and British spelling", "Same inventory", "Report \"Gray scarf, knitted, with tassels\"", "The grey knitted scarf is among the suggestions"),
  s("M09", MATCH, "Item that was never handed in", "Same inventory, no tablet in it", "Report \"Samsung tablet in a black folding case\"", "\"No match yet\", and nothing is suggested", "both"),
  s("M10", MATCH, "Naming only the type reveals nothing", "Same inventory", "For all eight types, report only the type's everyday name", "No item is suggested for any of the eight", "both"),
  s("M11", MATCH, "Right type, color, place and time but no description", "Same inventory", "Report \"black bag\", \"white electronics\" and \"brown wallet\" with the exact place and time of a real item", "No item is suggested"),
  s("M12", MATCH, "Fishing with a list of brand names", "Same inventory", "Report a list of ten brands and models with no real description", "No item is suggested"),
  s("M13", MATCH, "Items found long before the loss are left out", "An item found five days before the reported loss", "Report the same item in the same words, then again with the right day", "Nothing for the wrong day, the item for the right day"),
  s("M14", MATCH, "Only available items are suggested", "The same description on an unchecked, a reserved, a returned and an available item, and one at another campus", "Report that description", "Only the available item of the student's own campus is suggested"),
  s("M15", MATCH, "Never more than three suggestions", "Five near-identical notebooks", "Report that notebook, then search again", "Exactly three, ranked 1 to 3, and searching again gives the same three"),
  s("M16", MATCH, "Results say how they were made", "One match found without AI", "Open the matches page", "It says simple rules were used and never says AI compared anything", "both"),
  s("M17", MATCH, "Suggestions never leak desk secrets", "Checked item with a hidden detail, shelf and photo", "Find it as a student and inspect the full answer and the page", "No hidden detail, shelf, reference, photo or staff identity", "both"),
  s("M18", MATCH, "Contradicting photo in the app, live AI", "Live AI key, a lost report with a photo of a bottle and the text of a real wallet", "Search for matches", "The wallet is not suggested on its text alone", "ai"),
  s("M19", MATCH, "Photo that cannot be loaded does not skip the photo check", "Matching engine with photos on both sides. The student's photo, then the item's photo, fails to load", "Rank an item whose text matches perfectly", "The item is not accepted as if no photo had existed: it is held back, or clearly marked as not photo-checked"),
  s("M20", MATCH, "AI provider down", "Matching engine whose provider times out, refuses the key, is over its limit, or answers nonsense", "Run a search in each situation", "The result says it is unavailable or is labeled as rules, and is never labeled as AI"),

  s("C01", CLAIM, "Medium-value claim asks for two kinds of proof", "Student with a matched bag", "Open the claim form, send proof", "Two proof boxes are shown, the claim is sent, and the report says the desk is checking", "both"),
  s("C02", CLAIM, "High-value claim without full proof is refused", "Student with a matched electronics item", "Send the claim without context, then without proof of ownership, directly", "Both are refused and the report stays open", "both"),
  s("C03", CLAIM, "Low-value claim needs one proof and one reviewer", "Student with a matched bottle", "Claim with one detail, then one staff member approves", "One proof box, and one approval is enough"),
  s("C04", CLAIM, "Claiming through someone else's report is refused", "Two students with a match each", "Student 2 claims using student 1's report, then student 1's suggestion with their own report", "Both are refused and no claim is created"),
  s("C05", CLAIM, "An item that was not suggested cannot be claimed", "Student with an open report and an item that did not match", "Claim with an invented suggestion and with the item's own number", "Both are refused"),
  s("C06", CLAIM, "Two people claim the same item", "Two students matched to one item", "Both send a claim, staff open each", "Both claims are kept, and both show the warning that someone else claimed it", "both"),
  s("C07", CLAIM, "Copied proof is flagged", "Two students matched to one bag", "Both send the same proof, one with different capitals and spacing", "Staff see that two people sent the same proof, and two staff members are then required"),
  s("C08", CLAIM, "One person cannot approve a valuable item", "High-value claim, not yet checked", "One staff member approves straight away with every box ticked", "Refused, and the item is not reserved", "both"),
  s("C09", CLAIM, "The first checker cannot also approve", "High-value claim first checked by staff 1", "Staff 1 opens it again and tries to approve", "No approve button is shown, and a direct attempt is refused", "both"),
  s("C10", CLAIM, "A second staff member approves", "High-value claim first checked by staff 1", "Staff 2 approves with every box ticked", "Approved, the item is reserved and the student sees it is ready", "both"),
  s("C11", CLAIM, "Approving one claim closes the rival's", "Two competing claims, one checked", "Approve the first one, then try to approve the other", "The rival is rejected, the rival's report is open again, and approving it is refused", "both"),
  s("C12", CLAIM, "Every required check must be ticked", "High-value claim with a rival, first check done", "Approve four times, leaving out a different check each time", "All four are refused"),
  s("C13", CLAIM, "A new rival cancels the earlier check", "High-value claim first checked by staff 1", "A second student claims the item, then staff 2 tries to approve the first claim", "Refused until someone checks again with the new claim in view"),
  s("C14", CLAIM, "Rejecting a claim", "Submitted claim", "Staff reject it with a reason, the student opens the report", "The student sees it was not approved, sees no staff reason or hidden detail, and the report is open", "both"),
  s("C15", CLAIM, "A rejected claim cannot simply be repeated", "Claim rejected because the proof did not match", "The same student claims the same item again through a new report", "Refused"),
  s("C16", CLAIM, "Student withdraws a claim", "Submitted claim", "Withdraw it, then another student tries to withdraw one that is not theirs", "Own claim is withdrawn and the report reopens. The other attempt is refused"),
  s("C17", CLAIM, "Taking back an approval", "Approved claim with a live pass and a rejected rival", "Staff revoke the approval, then try the pass, then the rival claims again", "The item is available, the pass is refused, and the rival's claim is back in review by itself without being approved. A second claim from the rival is refused"),
  s("C18", CLAIM, "Daily limit of 5 claims holds", "Student with six matched reports", "Send all six claims at the same moment", "Five are saved and the sixth is refused as over the limit"),
  s("C19", CLAIM, "Staff cannot decide their own claim", "Student who claimed an item and then became staff", "They try to check, approve and reject their own claim", "All refused"),
  s("C20", CLAIM, "The history is complete and cannot be changed", "Item that went from drop-off to return", "Read its history as staff, then try to edit and delete entries, even with database owner rights", "Every step is listed in order with who did it, and every change is refused"),

  s("P01", PICKUP, "Approved student makes a pickup pass", "Approved claim", "Open the pickup page and make the pass", "A QR code, a countdown of about 10 minutes, and a 64-character code", "both"),
  s("P02", PICKUP, "No pass before approval", "Submitted, rejected and withdrawn claims", "Ask for a pass for each", "All refused"),
  s("P03", PICKUP, "Nobody else can make the pass", "Approved claim", "Another student, the staff member who approved it and another campus ask for the pass", "All refused"),
  s("P04", PICKUP, "Scanning the pass with a phone camera", "Android phone with Chrome signed in as staff, pass shown on another screen", "Tap Scan the student's pass and point the camera at the QR code", "The code fills in by itself, and the handover then works", "phone"),
  s("P05", PICKUP, "Identity must be confirmed", "Live pass", "Hand over without ticking the identity box, on the page and directly", "Both are refused and the pass still works afterwards", "both"),
  s("P06", PICKUP, "Successful handover", "Live pass", "Paste the code with spaces, tick the identity box, confirm", "Item returned, claim returned, report resolved, and the page confirms it", "both"),
  s("P07", PICKUP, "A used pass is refused", "Pass that was just redeemed", "Two different staff members use it again", "Both are refused and told not to hand anything over", "both"),
  s("P08", PICKUP, "A replaced pass is refused", "Student makes a pass, then a new one", "Use the first code, then the second", "The first is refused, the second works", "both"),
  s("P09", PICKUP, "An expired pass is refused", "Pass whose 10 minutes are over", "Use it, then make a new one and use that", "The expired one is refused and changes nothing, the new one works", "both"),
  s("P10", PICKUP, "Two desks redeem the same pass at once", "Ten approved claims with live passes", "For each pass, two staff members confirm at the same moment", "Exactly one handover succeeds each time, ten out of ten"),
  s("P11", PICKUP, "Two rival claims approved at once", "Five items with two fully checked claims each", "For each item, two staff members approve different claims at the same moment", "Exactly one approval succeeds each time, five out of five"),
  s("P12", PICKUP, "Handover and take-back at the same moment", "Five approved claims with live passes", "One staff member hands over while another revokes the approval", "One of the two succeeds each time, and item, claim and report agree with each other"),
  s("P13", PICKUP, "Wrong codes are refused", "Live pass", "Try an empty code, a short one, a random 64-character one and the right one with a changed last character", "All refused, and the real pass still works"),
  s("P14", PICKUP, "The student's phone notices the handover", "Pass open on the student's screen", "Staff complete the handover", "Within 15 seconds the student's page changes to \"It's back with you\" without a refresh", "both"),
  s("P15", PICKUP, "Two passes requested at once", "Approved claim open on two devices", "Both devices make a pass at the same moment, then staff try both codes", "Only one of the two codes works"),

  s("X01", CAMPUS, "Campus B's desk shows nothing from Campus A", "Campus A has items, claims and an approved pickup", "Sign in as Campus B staff and open items, claims, handover and analytics", "Empty lists and zero counts", "both"),
  s("X02", CAMPUS, "Campus B staff ask for Campus A's data", "Same", "Call every staff function with Campus A's number", "Every call is refused as forbidden", "both"),
  s("X03", CAMPUS, "Campus B staff mix their own campus with A's records", "Same", "Use Campus B's number with Campus A's item, claim and report", "Every call is refused or empty, and nothing changes"),
  s("X04", CAMPUS, "Direct database reading across campuses", "Same", "Campus B staff and students read every table directly with their own session", "No Campus A row from any table"),
  s("X05", CAMPUS, "Private photos stay private", "Campus A item with a photo", "A student, Campus B staff and a signed-out visitor fetch the file directly, then reuse a staff photo link after 65 seconds", "All refused, and the old link no longer works"),
  s("X06", CAMPUS, "Campus B cannot use Campus A's pass", "Live pass from Campus A", "Campus B staff redeem it under each campus number", "Both refused, and the pass still works at Campus A", "both"),
  s("X07", CAMPUS, "Students never see each other's claims or proof", "Two competing claims", "Each student lists claims, opens the other's by its address and reads the proof table directly", "Only their own summary. Everything else is refused", "both"),
  s("X08", CAMPUS, "Secrets never reach the logs", "All scenarios of this run finished", "Search the app's complete log for every password, pickup code, proof text and hidden detail used", "None is found", "both"),
  s("X09", CAMPUS, "Other websites cannot act for a signed-in user", "Signed in as student and as staff", "Send every kind of change with another site's origin, and as a plain web form", "Every one is refused, and private answers are marked never to be stored", "both"),
  s("X10", CAMPUS, "Hidden AI and system functions are closed", "Signed in as student and as staff", "Call the server-only matching functions and internal functions directly", "All refused"),

  s("F01", FAIL, "Database unreachable while filing a report", "Signed in as a student, database connection stopped", "File a report, restore the connection, reload", "A clear error and no success message. After the restore the app works, and no half-saved report exists"),
  s("F02", FAIL, "Photo storage down during a drop-off", "Signed in as staff, photo storage stopped", "Receive an item with a photo", "The item is saved with its reference, and the page says the photo was not saved"),
  s("F03", FAIL, "Answer lost after a drop-off was saved", "Signed in as staff, the connection drops after sending", "Receive an item", "The page does not claim success and says that the form can be sent again without saving twice. Sending it again from the same page returns the item that was saved first, and after a reload the item is listed once"),
  s("F04", FAIL, "Sign-in service down", "Signed in as staff, sign-in service stopped", "Open the desk and call staff functions, then restore the service", "No private data is shown while it is down, and the app works again afterwards"),
  s("F05", FAIL, "App restarts in the middle of a case", "Claim with its first check done, pass flow not started", "Restart the app, then finish approval, pass and handover with the same sessions", "Nobody has to sign in again and the case completes"),
];

/** Expected results that the project owner had changed after the first run. Results before that date keep their FAIL. */
export const changedExpectations = {
  F03: {
    was: "The page does not claim success and says to reload before trying again. After a reload the item is listed once",
    why: "PR 15 made saving retry-safe. A reload starts a new form with a new key, so telling staff to reload and try again would be the riskier advice",
    approvedBy: "Project owner", on: "2026-12-24", failedUntil: "2026-12-24T01-18-32-572Z-f0b6981.json",
  },
  C17: {
    was: "The item is available, the pass is refused, and the rival can claim again",
    why: "Since 20261226022935, taking back an approval returns the claims it closed to the queue, so the rightful claimant doesn't have to notice and start over",
    approvedBy: "Project owner", on: "2026-12-25", failedUntil: "2026-12-25T23-47-19-260Z-e11ae11.json",
  },
};
