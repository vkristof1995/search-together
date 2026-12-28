# Backlog

What was asked for and is not finished. Whoever finishes something moves it to **Done** with the commit. Order = order of work. Everything goes into iOS, Android and, where it makes sense, the web.

**All platforms stay in step, always.** A fix or a feature is finished when both apps have it, and the web if it has that screen, in the same change. If somebody can only build one of them, the pull request says what the others still need and it goes to the top of this list. `npm test` compares the texts of the two apps and fails when only one of them got something new.

## In progress

1. **Guide**: a very short introduction for searchers at first use, and a hands-on one for the team that opens each function. Both can be opened again. The team's one is also the description of what a moderator does. *In both apps; the web comes later.*

## Next

- **Requests for help in the task list too.** At the top of the tasks: open calls for help from searchers, in red, and below them what the team needs somewhere. Everybody who has joined and may see the place can read these and take one on with "I'm going", not only those who were asked. No more notifications than today. *Server and web are asked for; the apps come after that.*
- **Phones that stop apps in the background (Android).** Xiaomi, Huawei, Honor, Samsung, Oppo, Realme, OnePlus, Vivo and others end or starve apps when the screen is off. A walk must go on there too: ask for what the phone needs before the walk, lead to the right settings page of each maker, notice when recording was cut and go on by itself, and tell the person.
- **The searched strip a little wider.** It was made narrower because nobody sees that far, and is now a bit too thin. The same width in `public/geo.js` and both apps, with new test vectors.
- **New promo video.** The old one shows neither the apps nor what is new. Screen recordings of the iOS app and of the control centre on the web, cut together; recorded only after the three items above, so that it is not out of date at once.
- **Tidy up the apps, once everything else asked for is done.** Built step by step, they have grown wild: the same thing can be reached in several places (offering something is both a big button at the top and a row at the bottom of the details). Go through every screen on iOS, Android and web, list what is there twice, keep one place for each thing, remove or fold away the rest. The first screen of a search should hold only what somebody needs right now.
- **Found alive, or not: the apps.** *Server and web are done; the same screens are missing in iOS and Android.* Whoever reports "I found them" can say alive, not alive, or not sure; only the team learns it, and no notification ever tells it.
  - *Alive*: everybody who helped gets a notification, and the app shows a thank-you with numbers: how far they walked, how far everybody walked together, hours, helpers, area, and who walked how much. Anonymous helpers stay anonymous.
  - *Not alive*: the team is asked first whether the family has been told in person. Everybody else only learns, in the same neutral words as for "closed without a reason", that the search has ended. No numbers, no celebration, not in the public counter. Only the team sees the outcome.
- **A busy server asks for fewer uploads.** Live positions matter less than a server that keeps up: under load the phones collect their points and send them together, at most two minutes apart (after three minutes without news somebody counts as lost). The server measures its own load, not only the number of searchers; the phones wait longer after every refusal, and never all at the same moment. Calls for help, reports, requests and messages are never slowed down. Measured with a simulated crowd against a local server.
- **Standing still must not add distance.** GPS wanders, so ten minutes on one spot add 150 to 450 m to "searched N m", and now to the thank-you numbers too. Distance should only count once somebody has really moved away, by the same rule on the server, the web and both apps (`test/vectors`). Found by László.
- **Remove wrongly "searched" ground**, for example of somebody who drove through by car. Nobody can do it now, not even by banning them.
2. **Moderation against noise.** The point gets lost when everybody writes and reports. The team can mute one person (chat and reports separately, for a time), delete all they wrote, slow the chat down or let only the team write, pin messages, limit reports per person, merge and bulk-handle similar reports. Calls for help and "found" always get through to the team.
3. **Apply as moderator** when offering help. One tap of the team accepts it, without a link. The team can take rights away too. Moderators may accept too; an admin can only be changed by an admin.
4. **Super admin** (today: operator). Must never need a developer: search and ban people on the whole site, sign them out, delete profiles and content, reset passwords, manage every search, complaints, announcements for everybody, settings, backups, server state, and a log of all this that cannot be edited.
5. **Map layers from the team**: upload (GeoJSON, KML, GPX) or draw, for example where the flood is. Admins choose the colour, who sees it, and whether it always shows, can be hidden, or is off at first.
6. **Analytics and crash reports through Firebase**, with consent under the GDPR.
   - Nothing is sent, and no Firebase identifier is made, before the person says yes. Two separate choices, neither ticked in advance, both can be changed later in the profile.
   - It was asked whether crash reports can be compulsory. Consent that is forced is not valid, and Crashlytics stores an identifier on the phone, so the plan is to ask for it too. Apple and Google Play collect crashes by the choice made in the phone's own settings, which needs nothing from us.
   - Never in either: names, places, texts, anything about the missing person.
   - The privacy notice and the store forms have to say the same. A lawyer should read it before a public release.
   - Must stay optional for whoever runs their own server.
   - *Built into both apps, but switched off in every build until the privacy notice tells about it (`TELEMETRY` build settings).*
7. **Links that open the app** (iOS universal links, Android app links). A shared search, an invitation, a password reset or a notification opens the right page in the app if it is installed, otherwise the web page, as today.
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
- To try on real phones: long recording with the screen off, answering a request from a notification, foldables.

## Done

- The strip of searched ground shows beside the blue line, also where it is one square wide (apps; the web line follows).
- Three clear names in the apps: SOS, asking for something, offering something; the Hungarian texts everywhere (the English ones on the web follow).
- Areas on the map say what they are and how they stand, and open with a tap in the apps (the web follows).
- Battery saver during a walk (both apps): a switch, and by itself at 20% or when the phone saves power. The position is measured every 4 to 10 seconds and sent about once a minute; the searched strip stays whole. *How much longer a real phone lasts was not measured yet.*
- Other details about the person, with any name and value, also with a photo, also for the team only (both apps and the web)
- Found alive or not: only the team learns it, closing asks first whether the family knows, and after good news everybody who helped sees what they did together
- During a walk the map goes along with you, and returns by itself 15 seconds after you looked elsewhere (both apps and the web)
- Your whole route is drawn during a walk. Above the speed limit of the way you search the app says that the ground does not count as searched (both apps and the web)
- 22 map scenarios and the map fixes they led to, by László Szelenczey (pull request 2); the ones iOS needed are there too
- The team has "I can help" and "I need help somewhere" on the main panel too (both apps and the web)
- Server and web: found alive, or not. The team says how a search ended. *Alive*: everybody who helped is thanked and sees the common numbers. *Not alive*: only the team knows, and is asked first whether the family has been told in person; everybody else gets what they get when no reason is given.
- Everything that was loaded once is there without signal in both apps, with the time of the copy: profile, list, searches with chat and reports, notices, weather, photos, and on Android the map 5 km around. Apple's map has no way to save an area, so there only what was looked at may be left. *On the web notices and the map at first opening are still to come.*
- Searched ground is drawn whichever grid the server uses
- **The team closes, and four more decisions**: "I found them" is only a signal; admins and moderators close the search, after one more question, and a moderator never without a backup. Moderators may make and remove moderators, only admins touch admins and relatives. Closed without a reason has its own words, without "found". In a protected search strangers see neither the announcement nor links and notes, only public phone numbers. The map says that searched only means somebody walked there.
- iOS has all fixes of 28 December that Android got: only changed fields are saved, a scrolling finger does not move the place, a request for something else does not finish the area, the alarm shows over open pages too, protected details are explained, a ban says whom and what it ends
- The strip of searched ground is only as wide as people see: 8 m to each side on foot, 15 m with a dog, 6 m by bike or car (server `42affbd`, apps with the entry below)
- iOS: a call for help that has not arrived says so until it has, starts from where the phone is, and is never lost or sent in another name; it can be sent before the search has loaded; a link does not take anybody out of their walk; weak GPS is said
- Acceptance scenarios, and the fixes they led to on the web, the server and Android, by László Szelenczey (`fe31d98`)
- Private messages between the team and one helper, and the notification centre behind the bell (server `da645a3`)
- Test builds for Android through Firebase App Distribution, like TestFlight on iOS
- SMS beside the call button (`0267f79`)
- Finding somebody for a task: the app asks the nearest people (`e53d868`)
