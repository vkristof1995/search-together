# Backlog

What was asked for and is not finished. **Order = order of work: take the first open item.** Whoever finishes something moves it to **Done**. New wishes are written here at once; what is running is finished first.

**All platforms stay in step, always.** A fix or a feature is finished when both apps have it, and the web if it has that screen, in the same change. If somebody can only build one of them, the pull request says what the others still need and it goes to the top of this list. `npm test` compares the texts of the two apps and fails when only one of them got something new.

## What counts most

Every item is measured by these, in this order:

1. **It works.** No crash, no lost report, no dead button, also with weak signal, a full search and an old phone.
2. **The most important things are the easiest and quickest:** start to search, report something, call for help, answer a request; for the team: see what waits, decide it, send somebody. Every minute counts, and people use this cold, tired and with one hand.
3. **Everybody sees what matters to them now, and nothing else.** A searcher: where to go, what to look for, what is dangerous. The team: what needs a decision, who needs help, where nobody has searched.
4. **Finding and filtering is quick,** with 300 people and 700 things on the map too.
5. **Simpler with every change.** One way to do one thing, one word for one thing. Before adding a button, look for one to remove.

How to check a screen: count the taps from opening the app; can it be used with the thumb of one hand; does a new user know what to press without reading; what happens without signal; what happens with 300 of them (the crowd test); large text, VoiceOver and TalkBack.

## 1. Reliability

- **Crash on iPhone when a page opens** (TestFlight report of 2026-12-28, iOS 27.2.1, 36 seconds after the start, after a tap). UIKit fails while it puts a sheet on the screen: `UIWindow addKeyboardLayoutGuideIfNeeded` → `UIKeyboardLayoutGuide constrainToReference` → `NSLayoutConstraint _setActive`. **Not reproduced and not proven fixed.**
   - Tried without a crash: about 250 quick switches of pages and searches by links on iPhone and iPad simulators; a notification opened from the list of searches; random taps with a UI test.
   - Changed as a precaution: a notification opened from the list of searches waits until its sheet is gone (`Center.swift`).
   - Next: ask what was tapped; try the camera, which only a real phone has (`Camera` is shown in a `.sheet` from the report and full screen from the chat), another keyboard than Apple's, a tap on a push notification while a page is open, and coming back from the background.
   - `App.swift` swaps `Home` and `Search` as the root view, and `Search.swift` hangs about ten `.sheet` modifiers on one view. One enum for everything that can be open (one sheet at a time) would make two pages opening at once impossible, and is simpler too.
- **Know about crashes without being told.** Look at the TestFlight reports after every test build. Crash reports in the apps are built in but switched off, see "Crash reports" below.
- **An automatic walk through the main paths before every test build,** on iPhone, iPad, Android phone and tablet: open a search, start, report with a photo, SOS and cancel it, answer a request, filter, find, chat, close every page. It fails on a crash or a dead button. Today this is done by hand, and only partly. `tools/e2e.mjs` does it for the web; its map filter step has to follow the new layout (the filter panel is folded at first, the legend row is new).
- **Seen in code or tests only, not yet by eye:** the line "Join to see the searchers and reports" on all three; an opened marker that the filter hides, by tapping in the apps; "delete all they wrote"; the mute form and the rules page on iPhone; the list scroll fix on Android.
- **The red bar of a call for help covers the newest message** in the chat on Android.
- **Web in Safari:** the page used much processor and graphics power. The endless animation on every live searcher is gone; to be measured in Safari with the crowd test. Whether the service worker registers in Safari is not checked either.
- **A call for help is expensive in a very big search.** Telling everybody takes the server 0.3 to 0.5 ms for each person, all at once, so with 3000 people everything else waits for a second or more. Check the rights of the whole group together, or do it in small parts.
- **On real phones:** a long recording with the screen off, also by car; Xiaomi, Huawei, Samsung and other makers that stop apps in the background; answering a request from a notification; drawing an area with hundreds of markers (it stuttered, both apps have a fix that nobody has confirmed yet); a foldable.

## 2. The main things, quicker and easier

- **Walk through the five main paths on every platform and shorten them** (proposal for the targets: start to search in 1 tap from the open search, SOS in 2 taps with a chance to take it back, a report in 3 taps without typing, an answer to a request in 1 tap also from the notification, a found person in 2 taps). Write the number of taps before and after into the pull request.
- **A much better page for whatever is tapped on the map,** with more data: a request, a report, a task, a zone, an offer of help, a searcher. The same order for every kind and on every platform:
   1. what it is, its state, how old it is, who it is from
   2. how far it is from me, a small map, "Take me there"
   3. the one or two things that can be done now, as big buttons (confirm, take it, send somebody, write, call)
   4. photos and videos, the text, the own data fields
   5. who is on it or was asked, and what each of them answered
   6. what has happened to it, by whom and when (the server has to keep this: today only the log has it, without the id of the report)
   7. what is nearby: searchers, reports, tasks, searched ground
   8. share, edit, delete
- **Photos and videos with a report:** several of them in one report, from the camera or the gallery, on iOS, Android and the web. Today a report takes one photo (`/api/photos`: JPG, PNG or WebP up to 6 MB, one `photo` for each report). Uploads must survive weak signal: the report goes first, the files follow by themselves. Places and other hidden data are removed from the files, and the server limits size and length.
- **One request for several things.** At "What is needed there?" more than one chip can be chosen (dog and drone and transport), each with how many people. It is sent as one request.
   - One person may only be able to do one of them, another person another. The dispatcher puts the people together: for each thing the nearest who offer it, nobody asked twice at once, and it goes on asking for what is still missing. The card shows for each thing how many are found.
   - Whoever is asked sees what they are asked for, and what else is needed there.
   - **Own kinds:** the team can type a new kind. Once added, it is a chip from then on wherever these chips are: requests, offers of help, search and map filter.
   - Server first, then the web and both apps.
- **Anybody can ask for something, not only the team,** and anybody can take it (server, web, both apps). No approval. At most 2 open requests for one person, gone after 6 hours. Only people nearby get a push; everybody else sees it among the tasks. What the team asks for comes first, the others say "a searcher asks". The team can take one over or delete it, and can turn the whole thing off in a search. Whoever asked sees no phone number and no exact place of those who come; they write to each other in the app. SOS stays a thing of its own.
- **Nobody needs approval to search or help.** That is so with the default settings already; only a protected search asks. "Asking to join" must not show up anywhere else, also not from before the settings were changed.
- **Apply as a moderator** when offering help, with a short description of what a moderator does. This is the only thing that needs approval: one tap of the team accepts it, without a link. The team can take rights away too. Moderators may accept too; an admin can only be changed by an admin. Server first.

## 3. Filtering and finding

There already, on all three: filter by kind and state, by a drawn area (rectangle, circle, outline), the lists follow the filter and say how much it hides, a search over everything, the legend that is a filter too on big screens, an opened marker shows even if the filter hides it.

- **The filter on a phone** has no quick way yet: the legend is only on big screens. Proposal: a row of the same signs that slides sideways under the search field, and folds away.
- **Ready-made filters, one tap** (proposal). For the team: "Waits for a decision", "Nobody took it yet", "No signal for 30 minutes", "New in the last hour". For searchers: "Near me", "Mine", "Only what is dangerous".
- **Filter by time:** the last hour, today, since I last looked (proposal).
- **Search and filter are one thing.** What is typed in the search field narrows the map and the lists too, together with the kinds and the area; one button clears all of it (proposal).
- **Own filters can be saved** with a name by the team, and shared with the other members of the team (proposal).
- **Searched ground hardly shows on a green forest** in the light map: walked once it is a pale green on pale green. Another colour or an outline, on all platforms alike.

## 4. What matters now, to whom

- **The first screen of a searcher** answers four questions without scrolling: who are we looking for (photo, clothes, last seen), where should I go, what is new from the team, is there danger nearby (proposal; today the details page lists everything one after the other).
- **The first screen of the team** is one list of what needs a decision, the most urgent first, and each line can be decided there: calls for help, "found", reports to check, requests nobody took, searchers without signal. Today these are four counters that open lists.
- **Notifications by weight.** With 150 searchers the list fills with "no signal for half an hour, are they all right?", one line for each person. Put the same kind together ("6 people have not sent a signal"), show what is urgent first, and let what is settled disappear.
- **Where nobody has searched yet** is shown to the team by itself, with a suggestion for the next area (proposal).
- **Moderation against noise, what is left:** both apps have muting, deleting all somebody wrote, the rules of the chat and the reports, a pinned message, several reports at once and merging similar ones; to be checked on all of them against `docs/api.md`, "Against noise". Calls for help and "found" always get through to the team.

## 5. Simpler

- **Go through every screen and take things out.** For each button: who presses it, how often, is there another way to the same thing. Keep one way. Write the list of what was removed here.
- **One word for one thing,** in the texts of all platforms (`shared/texts/hu.json`): task, request, report, offer, announcement, SOS. "Help" was used for too many of them.
- **The panel of the team on a phone covers more than half of the map** when it opens. Proposal: the four counters become one row of chips.
- **The code too:** `Search.swift`, `Search.kt` and `views.js` have grown large. Cut them along the screens while working on them, not in one big change.
- **Guide:** a very short introduction for searchers and a hands-on one for the team is in both apps; the web has none yet. If a screen needs explaining, first make the screen simpler.

## 6. Bigger things, after the above

- **Super admin** (today: operator). Must never need a developer: search and ban people on the whole site, sign them out, delete profiles and content, reset passwords, manage every search, complaints, announcements for everybody, settings, backups, server state, and a log of all this that cannot be edited.
- **Map layers from the team:** upload (GeoJSON, KML, GPX) or draw, for example where the flood is. Admins choose the colour, who sees it, and whether it always shows, can be hidden, or is off at first.
- **Zones, later:** call the volunteers inside a circle, no signal here, a time from when to when a zone counts, and for disasters flood, fire, evacuation and places to work, together with the map layers of the team.
- **Crash reports through Firebase**, with consent under the GDPR. No usage analytics.
   - Nothing is sent, and no Firebase identifier is made, before the person says yes. Not ticked in advance, and it can be changed later in the profile.
   - It was asked whether crash reports can be compulsory. Consent that is forced is not valid, and Crashlytics stores an identifier on the phone, so the plan is to ask for it too. Apple and Google Play collect crashes by the choice made in the phone's own settings, which needs nothing from us.
   - Never in them: names, places, texts, anything about the missing person.
   - The privacy notice and the store forms have to say the same. A lawyer should read it before a public release.
   - Must stay optional for whoever runs their own server.
   - *Built into both apps, but switched off in every build until the privacy notice tells about it (`TELEMETRY` build settings).*
- **Links that open the app** (iOS universal links, Android app links). A shared search, an invitation, a password reset or a notification opens the right page in the app if it is installed, otherwise the web page, as today.
   - Server: `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`, with the app ids from settings, so that every operator can use their own build.
   - Apps: the address of the server as an associated domain and a verified intent filter, both from the build setting. The paths `/s/…` and `/join/…` are understood already.
   - Needs the final public domain on the normal https port: Apple fetches the file from there, so it can't be tried on the private test address.

## Later, or waiting for a decision

- **Disasters** (flood, fire): an event type beside the missing person, large groups with shifts, several sites, check-in and check-out, equipment, "leave the area now".
- **White label**: name, colours, icons, texts and server address from settings.
- A **practice search** with made-up data, so that the team can train without risk.
- Sign in with Apple and Google. Needs the server side first.
- Google Maps on Android. Needs billing on the Google project.
- Reporting and blocking people, which the stores require (part of moderation and super admin).
- **New promo video: on hold** until the apps have been tidied up, because much will still change. The old one shows neither the apps nor what is new. Screen recordings of the iOS app and of the control centre on the web, cut together; recorded only after parts 1 to 5, so that it is not out of date at once.

## Done

- **Filter by a place:** a rectangle, a circle or a drawn outline; the map and every list show only what is inside.
- **Every filter works on the lists too,** with a line that says how much is hidden and one tap to show everything.
- **Switches instead of checkboxes in the apps;** checkboxes only on the web, always in sight there on a big screen, and foldable.
- **Side panels can be folded away** on the web and on tablets; the choice is remembered.
- **Announcement button** on the first screen of the team, on all three.
- **Markers are not grouped at first,** everywhere.
- **Always-there filter buttons that are the legend too, on big screens** (web, iPad, Android tablets): a row of icon buttons at the bottom of the map, one for each kind of thing, in its colour when it shows and grey when it does not. Names and numbers stand under them and can be hidden. The panel with every detail stays behind the layers button.
- **The search field stands over the map, at the top, in the navigation bar on iOS,** not in the side panel; on phones too (web, both apps). So: panel on the left, chat on the right, search above, legend below.
- **Say why the map is empty for who has not joined.** A visitor reads "110 searching now" but gets no searchers, reports or requests from the server, so the map looks broken. Say on the page and on the map that they show after joining or signing in, with a button for it. The web first, then both apps the same way.
- Whoever starts to search is asked whether they offer other help too, or only search now (both apps and the web).
- Wrongly searched ground can be taken off the map by the team: one walk (this can be undone), or everything inside an outline (both apps and the web).
- One search over everything in a case, and a map filter by every kind and state there is (both apps and the web; `find.js` on the web, `Find` in the core of the apps).
- Tiny dots from far away, close by the marker with its icon; grouping with numbers only for those who switch it on (both apps and the web).
- Markers on the map, and the rows of the lists, are told apart by icons, not only by colour (both apps and the web).
- **Very many people, in both apps and on the web**: somebody is chosen from a list with search, the nearest first; long lists show their beginning, free people and open tasks come first, finished ones are folded; many markers become one with a number; no lines to everybody who was only asked. Tried with 450 people. The server asks nobody a second thing while the first question is open, unless there is nobody else.
- Everything has been simplified, in both apps and on the web: one form and one list for everything there is to do, three kinds of report, three presets with an "Advanced" page, a short coordination menu, one thing that stands out on the first screen, no distance circles, no car as a way of searching, the common chat off until the team turns it on.
- Zones in both apps: danger, no entry, probably here, meeting point. The phone warns whoever walks into the first two. A report becomes a zone with one tap.
- The team decides which map layers people see, and everybody can change what is not fixed (both apps and the web).
- Holding a finger on the map (right click on a computer) offers everything that can be done at that place, and a request can be for an area (both apps and the web).
- From the live test of 28 December: a push to every main admin for a new offer, lines to the goals can be hidden, every notification opens what it is about, requests reach everybody nearby, offers of help are on the first screen of the team.
- Found alive, or not: how it is reported, closed and told, and the thank-you with numbers (both apps and the web).
- Android phones that end apps in the background (Xiaomi, Huawei, Honor, Samsung, Oppo, Realme, OnePlus, Vivo and others): the exemption is asked for with the first walk, a sheet leads through the settings of the maker, a silent GPS is asked anew, and a notification says at once when recording has stopped (`Steady.kt`). Tried by ending the app on an emulator; still to be tried on real phones of these makers.
- The searched strip is a little wider: 12 m to each side on foot, 18 with a dog, 10 by bike or car.
- Standing still adds no distance: one rule for the server, the web and both apps, with shared test cases
- A busy server asks for fewer uploads, and only turns points away when that is not enough; calls for help, reports and messages are never slowed down (`server/load.mjs`, measured with `tools/load.mjs`; both apps and the web)
- The strip of searched ground shows beside the blue line, also where it is one square wide (both apps and the web).
- Three clear names: SOS, asking for something, offering something (both apps and the web)
- Areas on the map say what they are and how they stand, and open with a tap (both apps and the web)
- What the team needs, and calls for help, are at the top of the tasks, and anybody who may see the tasks can take them (both apps and the web)
- Battery saver during a walk (both apps): a switch, and by itself at 20% or when the phone saves power. The position is measured every 4 to 10 seconds and sent about once a minute; the searched strip stays whole. *How much longer a real phone lasts was not measured yet.*
- Other details about the person, with any name and value, also with a photo, also for the team only (both apps and the web)
- Found alive or not: only the team learns it, closing asks first whether the family knows, and after good news everybody who helped sees what they did together
- During a walk the map goes along with you, and returns by itself 15 seconds after you looked elsewhere (both apps and the web)
- Your whole route is drawn during a walk. Above the speed limit of the way you search the app says that the ground does not count as searched (both apps and the web)
- 22 map scenarios and the map fixes they led to, by László Szelenczey (pull request 2); the ones iOS needed are there too
- The team has "Offer something" and "Ask for something" on the main panel too (both apps and the web)
- Server and web: found alive, or not. The team says how a search ended. *Alive*: everybody who helped is thanked and sees the common numbers. *Not alive*: only the team knows, and is asked first whether the family has been told in person; everybody else gets what they get when no reason is given.
- Everything that was loaded once is there without signal in both apps, with the time of the copy: profile, list, searches with chat and reports, notices, weather, photos, and on Android the map 5 km around. Apple's map has no way to save an area, so there only what was looked at may be left. *On the web notices and the map at first opening are still to come.*
- Searched ground is drawn whichever grid the server uses
- **The team closes, and four more decisions**: "I found them" is only a signal; admins and moderators close the search, after one more question, and a moderator never without a backup. Moderators may make and remove moderators, only admins touch admins and relatives. Closed without a reason has its own words, without "found". In a protected search strangers see neither the announcement nor links and notes, only public phone numbers. The map says that searched only means somebody walked there.
- iOS has all fixes of 28 December that Android got: only changed fields are saved, a scrolling finger does not move the place, a request for something else does not finish the area, the alarm shows over open pages too, protected details are explained, a ban says whom and what it ends
- The strip of searched ground is only as wide as people see: 12 m to each side on foot, 18 m with a dog, 10 m by bike or car (first 8, 15 and 6 m; server `42affbd`, apps with the entry below)
- iOS: a call for help that has not arrived says so until it has, starts from where the phone is, and is never lost or sent in another name; it can be sent before the search has loaded; a link does not take anybody out of their walk; weak GPS is said
- Acceptance scenarios, and the fixes they led to on the web, the server and Android, by László Szelenczey (`fe31d98`)
- Private messages between the team and one helper, and the notification centre behind the bell (server `da645a3`)
- Test builds for Android through Firebase App Distribution, like TestFlight on iOS
- SMS beside the call button (`0267f79`)
- Finding somebody for a task: the app asks the nearest people (`e53d868`)
