# Mobile validation

Part of the release acceptance criteria. Tested code: `9df2fc9d50d38c076b3b987e97cdc97c4897aa95`, which is `39728e7` plus the phone fixes. Date: 2026-12-23 UTC.

The 15 emulated checks were repeated on the final application code (`ce446ad`) on December 25 and passed. WebKit was not repeated.

**Every PASS below comes from software on a computer.** Separately, Yasmin Turki Alharbi of our team reported testing the app on an iPhone 14 Pro with Safari. We have no record here of the version, steps or results, so the Phone column stays "Not tested". The release is not proven on a phone until the last section is filled in.

| Label | What it means |
| --- | --- |
| Emulated | Chromium set to a phone's screen size, touch and browser name. It is not Android and not an iPhone |
| WebKit | WebKitGTK 2.52 on Linux. It shares its engine with Safari, but it has no iPhone camera, home screen or toolbar |
| Phone | A real device, following the steps in the last section. **Not recorded yet** |

Emulated and WebKit runs used a disposable local database and a stand-in for Cohere, so they say nothing about AI accuracy or the hosted site.

## Acceptance criteria

| # | Criterion | Emulated | WebKit | Phone |
| --- | --- | --- | --- | --- |
| 1 | Main student journey works in Android Chrome and iOS Safari | PASS (MB06) | PASS, in parts | Not tested |
| 2 | Manifest is valid, icons load, Chromium reports no installation problem | PASS (MB01) | Not possible | Not tested |
| 3 | Opens from the home screen without browser bars | Not possible | Not possible | Not tested |
| 4 | Student and staff pages fit 320, 360, 390, 412 and 430 px, and 740 x 320 landscape | PASS (MB04, MB05) | PASS, student pages at 447 px | Not tested |
| 5 | Sign in, stay signed in after closing and after the token expires, sign out | PASS (MB02, MB03) | PASS, sign in and reload | Not tested |
| 6 | A photo can come from the camera or the gallery. Large and sideways photos work | PASS (MB08, MB09, MB15). Files were supplied, no camera opened | PASS, gallery field | Not tested |
| 7 | Photo and text matching, and a contradicting photo is rejected | PASS with a stand-in for Cohere (MB08) | PASS for a matching photo | Not tested with live AI |
| 8 | Claim, review, ready and returned states show correctly | PASS (MB06) | PASS for ready and returned | Not tested |
| 9 | The pickup QR code is fully on screen and readable at every size above | PASS (MB07) | PASS | Not tested |
| 10 | Slow network: usable, and a double tap creates one report | PASS (MB10). First page 8 s at 400 kbps, then 1.3 s | Not run | Not tested |
| 11 | Lost connection: no false success, typed text, photo and pass stay | PASS (MB11 to MB14) | Not run | Not tested |

Results: `acceptance/results/mobile-*.json`. Scripts: `acceptance/mobile.mjs` and `acceptance/webkit.mjs`.

## Problems found in `39728e7` and fixed

| Problem on a phone | Now |
| --- | --- |
| The student's photo field asked only for the gallery. Users of Chrome on Android 14 and later report that no camera choice appears. Staff fields opened only the camera | Two buttons: Take a photo, Choose a photo |
| On small screens the menu covered part or all of the pickup QR code when the pass appeared | A larger code that scrolls into view |
| With a weak signal, coming back from the camera cleared the page and the chosen photo | The page and photo stay, with an error message |
| Tapping a link offline replaced the app, and an open pass, with a browser error page | The app stays and says it is offline |
| A request without an answer waited more than 40 seconds with no message | It stops after 30 seconds, or 90 with a photo. For a report it says to look in Your reports before sending again |
| An unreadable photo said only "Something went wrong" | It says which photo types work |
| With photo storage down, staff read "Your account can't do this" | "Photos can't be saved right now" |

Nothing is stored on the phone for offline use. Private pages, proof and pickup codes are never cached by the app.

## Known limits

- **Scanning needs Chrome on Android.** Safari on iPhone and the Windows browsers tried so far have no built-in QR reader. Staff there type or paste the 64-character code.
- **Installation can't be proven while the site is behind the Vercel sign-in.** A browser asks for the manifest without that sign-in, so Vercel should refuse it. Test criteria 2 and 3 once the address is public. A failure before that is not an app fault.
- **An installed iPhone app may ask for a sign-in once more,** because its storage is separate from Safari's.
- **Starting the app with no connection shows the phone's own offline page.** Showing our own would need a service worker, which this release doesn't have.

## Test on a real phone

Do this once per phone: one Android phone with Chrome and one iPhone with Safari. About 15 minutes each. Use invented items only. Start descriptions with `smoke-1223`.

Steps P4 to P9 create permanent records on `test-database`, so the project lead approves them first. A student account can send 5 claims and 10 reports in 24 hours. The AI trial key allows about one new photo search a minute.

Write down the phone model, the system version, the browser version, the site's commit and the time.

| # | Do this | Expected |
| --- | --- | --- |
| P1 | Open the site address. If Vercel asks, sign in with the account that owns the project | The CampusFound page appears and nothing is cut off |
| P2 | Sign in with a student test account | The student home page |
| P3 | Close the browser completely, wait a minute and open the site again | Still signed in |
| P4 | Report a lost item | "Your report is open" |
| P5 | Tap Find possible matches, then **Take a photo** | The camera opens. After the photo it says "Photo added" |
| P6 | Tap **Choose a photo** instead | The gallery opens. Search with a photo that matches the desk's item: it is suggested |
| P7 | On a new report, search with a photo of a different thing | Nothing is suggested |
| P8 | Send a claim, let two staff members approve it, then make the pickup pass | The whole QR code is on screen |
| P9 | Scan it with staff signed in on an Android phone, or enter the code by hand | The student's phone changes to Returned within about 5 seconds |
| P10 | Turn on airplane mode, tap Reports, then turn it off | A yellow offline message. The app stays and works again afterwards |
| P11 | **Public address only.** Android: Chrome menu, Add to Home screen, Install. iPhone: Share, Add to Home Screen | The purple tag icon appears with the name CampusFound |
| P12 | **Public address only.** Open it from the icon | No address bar. It opens the student page or the sign-in page |
| P13 | On the sign-in page, tap each field, then the eye | The keyboard doesn't hide the field you type in, the page doesn't zoom, and the password shows and hides |
| P14 | Save the sign-in in the phone's password manager, sign out, and let it fill the form | Both fields fill and one tap on Sign in is enough |
| P15 | Sign in with a wrong password | One clear message, and the email address stays |
| P16 | First sign-in of a student: close "Be prepared before it's lost", then sign in on another device | It fits the screen and both buttons can be reached. It doesn't come back on the other device |
| P17 | Profile, then "Be prepared before it's lost" | The examples open and nothing asks for a photo |
| P18 | Home, then "Found something?" | "Take it to the campus desk" lists only this campus's real desks |

| Phone | System and browser | Commit | P1 to P18 | Tester and time |
| --- | --- | --- | --- | --- |
| Android | | | Not tested | |
| iPhone | Reported: iPhone 14 Pro, Safari | Not recorded | Not recorded step by step | Yasmin Turki Alharbi, time not recorded |

## Sources

- [Camera choice missing on Android 14 and 15](https://blog.addpipe.com/html-file-input-accept-video-camera-option-is-missing-android-14-15/), tested by that site with video fields
- [User reports of the same with image fields](https://community.glideapps.com/t/image-picker-does-not-show-camera-option-in-chrome-android/74777)
