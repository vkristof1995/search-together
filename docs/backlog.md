# Backlog

What was asked for and is not finished. **Order of work: every P1 first, from the top; then P2, then P3.** Whoever finishes something moves it to **Done**. New wishes are written here at once; what is running is finished first.

**All platforms stay in step, always.** A fix or a feature is finished when both apps have it, and the web if it has that screen, in the same change. If somebody can only build one of them, the pull request says what the others still need and it goes to the top of this list. `npm test` compares the texts of the two apps and fails when only one of them got something new.

## What counts most

Every item is measured by these, in this order:

1. **It works.** No crash, no lost report, no dead button, also with weak signal, a full search and an old phone.
2. **The most important things are the easiest and quickest:** start to search, report something, call for help, answer a request; for the team: see what waits, decide it, send somebody. Every minute counts, and people use this cold, tired and with one hand.
3. **Everybody sees what matters to them now, and nothing else.** A searcher: where to go, what to look for, what is dangerous. The team: what needs a decision, who needs help, where nobody has searched.
4. **Finding and filtering is quick,** with 300 people and 700 things on the map too.
5. **Simpler with every change.** One way to do one thing, one word for one thing. Before adding a button, look for one to remove.

**P1**: somebody could be hurt, a search could fail, or the main things are slow without it. **P2**: makes a search clearly better. **P3**: good to have. *Idea*: comes from the research of 28 December 2026 (`research.md`) or from working on the code; nobody asked for it, so it can be dropped or changed. The rest was asked for.

How to check a screen: count the taps from opening the app; can it be used with the thumb of one hand; does a new user know what to press without reading; what happens without signal; what happens with 300 of them (the crowd test); large text, VoiceOver and TalkBack.

## Start here: the first twelve

**Before all of them, asked for on 28 December 2026:**

- **People who are not at home with technology have to be able to use it.** Too many features make it too complicated, and then nobody uses it. So: every new thing has to earn its place, what few people need goes one level deeper or away, and nothing is added to a first screen without taking something off it.
- ~~Whoever has taken on a task sees only that task~~ done, see Done.

1. ~~The crash on iPhone~~ done
2. ~~The automatic walk through the main paths, so that no build goes out with a dead button~~ done, the rest is in part 1
3. ~~Better pages for whatever is tapped on the map~~ the main part is done, the rest is in part 2
4. ~~What one has to know about the missing person, as chips~~ done
5. ~~The first screen of the team: one list of what needs a decision, decided there~~ done
6. ~~The five main paths in fewer taps, SOS and the report first~~ done as far as it is safe, see part 2
7. ~~The filter on a phone, with ready-made filters~~ done, see part 3
8. ~~Notifications by weight~~ done, see part 4
9. ~~Take things out of every screen, and the small panel of the team on a phone~~ done once, see part 5
10. ~~The map without signal on iPhone~~ done, still to be tried on a real phone in flight mode
11. ~~Photos and videos with a report~~ done, still to be tried on real phones
12. ~~The first screen of a searcher~~ done

Then the other P1 items from the top.

## 1. Reliability

- P1 · **Know about crashes without being told.** Look at the TestFlight reports after every test build. Crash reports in the apps are built in but switched off, see "Crash reports" below.
- P1 · **The automatic walk, what is left** (`tools/walk.mjs`, see Done): iPad and Android phone, a photo with the report, and the web's `tools/e2e.mjs`, whose filter step has to follow the new layout. To be run before every test build.
- P1 · **Seen in code or tests only, not yet by eye:** the line "Join to see the searchers and reports" on all three; an opened marker that the filter hides, by tapping in the apps; "delete all they wrote"; the mute form and the rules page on iPhone; the list scroll fix on Android.
- P2 · **Web in Safari:** the page used much processor and graphics power. The endless animation on every live searcher is gone; to be measured in Safari with the crowd test. Whether the service worker registers in Safari is not checked either.
- P2 · **A call for help is expensive in a very big search.** Telling everybody takes the server 0.3 to 0.5 ms for each person, all at once, so with 3000 people everything else waits for a second or more. Check the rights of the whole group together, or do it in small parts.
- P1 · **On real phones:** a long recording with the screen off, also by car; Xiaomi, Huawei, Samsung and other makers that stop apps in the background; answering a request from a notification; drawing an area with hundreds of markers (it stuttered, both apps have a fix that nobody has confirmed yet); a foldable.
- P1 · **Battery, signal and GPS seen before it is too late** (*idea*): the team sees who has under 15% battery or no signal for long, and the searcher is told to turn back in time. The numbers are there on the phone already; to be checked what the team gets of them.
- P1 · **Nothing is ever lost** (*idea*): a test that switches the network off, kills the app and restarts the phone in the middle of a walk, a report with a photo and an SOS, and then compares what arrived. On both apps, and on the web as far as a browser can.
- P2 · **Time-sensitive notifications** (*idea*). A call for help and a request in person should come through Focus on iOS (`interruption-level: time-sensitive`) and have their own loud channel on Android. The server does not send the level today. Critical alerts, which sound even on silent, need a permission from Apple; ask for it for SOS only.
- P2 · **A page that says whether it works** (*idea*): server, live connection, push, last backup, for the super admin; and "Try it" in the profile of everybody: position, notification and upload are tested in ten seconds before setting off.
- P2 · **Daily backup to another place, and an alert when the server is down.** From the roadmap.
- P2 · **Field test:** 5 to 10 people, an hour in a wood, old phones too. From the roadmap. Nothing shows more.
- P3 · **Fixed limits that a build must keep** (*idea*): start of the app, opening the crowd test, frames while the map moves, size of the app. Measured before each release.
- P1 · **Try the map in flight mode** on a real iPhone and Android phone and in the browser, in a search that was opened before. Then say on the start page "map saved" or "not yet" (*idea*).
- P2 · **Not everybody hears the push** (*idea*). In studies of volunteer alerts 17 to 47% answered, and in one of them 32% never got the message. So: count who really got it, ask the next ones by themselves after a short time (to be checked how long it is today), and show the team "asked 8, got it 5, coming 2".
- P2 · **Ask few people first, then more** (*idea*): calling everybody each time wears them out. Rings by distance, no more than a few calls a day for one person except SOS, and "not today" with one tap.
- P2 · **Old apps keep working** (*idea*): a test that runs the previous version of both apps against the new server, and a kind message when an app is too old.
- P2 · **A trial of the bad day** (*idea*): 300 phones, SOS, a full disk, a restart of the server in the middle of it, restoring the backup, all at once on the test server. Written down step by step, with how long it took.
- P3 · **Radio without a network** (*idea*): small LoRa radios (Meshtastic) carry positions and short messages where no phone works, first SOS, then positions. Mountain and cave rescue try them. Only a bridge: one phone with a radio passes on what it hears. Rescue teams have to ask for it first.

## 2. The main things, quicker and easier

- P2 · **The five main paths, what is left** (*idea*). Taps today, from the open search: SOS 2, start 2, a report 3 with a word or a photo, "found" 3, an answer 1 from the notification and 2 in the app. The second tap at the start stays: it shows what to look out for and what is recorded. Still worth trying: SOS held for a second instead of a form (below), and "found" as a button of its own.
- P1 · **A much better page for whatever is tapped on the map,** with more data: a request, a report, a task, a zone, an offer of help, a searcher. Built on all three on 29 December 2026: how far it is, the way there right after the decision, and for the team "New task here" from a report. Left, only as far as it does not make the page busier: 4 to 7. The same order for every kind and on every platform:
   1. what it is, its state, how old it is, who it is from
   2. how far it is from me, a small map, "Take me there"
   3. the one or two things that can be done now, as big buttons (confirm, take it, send somebody, write, call)
   4. photos and videos, the text, the own data fields
   5. who is on it or was asked, and what each of them answered
   6. what has happened to it, by whom and when (the server has to keep this: today only the log has it, without the id of the report)
   7. what is nearby: searchers, reports, tasks, searched ground
   8. share, edit, delete
- P2 · **Photos and videos, what is left:** a picture with "I found them" on the web; filming with the camera of a real phone; how far an upload has got.
- P2 · **One request for several things.** At "What is needed there?" more than one chip can be chosen (dog and drone and transport), each with how many people. It is sent as one request.
   - One person may only be able to do one of them, another person another. The dispatcher puts the people together: for each thing the nearest who offer it, nobody asked twice at once, and it goes on asking for what is still missing. The card shows for each thing how many are found.
   - Whoever is asked sees what they are asked for, and what else is needed there.
   - **Own kinds:** the team can type a new kind. Once added, it is a chip from then on wherever these chips are: requests, offers of help, search and map filter.
   - Server first, then the web and both apps.
- P2 · **Anybody can ask for something, not only the team,** and anybody can take it (server, web, both apps). No approval. At most 2 open requests for one person, gone after 6 hours. Only people nearby get a push; everybody else sees it among the tasks. What the team asks for comes first, the others say "a searcher asks". The team can take one over or delete it, and can turn the whole thing off in a search. Whoever asked sees no phone number and no exact place of those who come; they write to each other in the app. SOS stays a thing of its own.
- P1 · **Nobody needs approval to search or help.** That is so with the default settings already; only a protected search asks. "Asking to join" must not show up anywhere else, also not from before the settings were changed.
- P2 · **Apply as a moderator** when offering help, with a short description of what a moderator does. This is the only thing that needs approval: one tap of the team accepts it, without a link. The team can take rights away too. Moderators may accept too; an admin can only be changed by an admin. Server first.
- P2 · **The walk on the lock screen** (*idea*): Live Activity and Dynamic Island on iOS, the ongoing notification on Android: how long, how far, sending or waiting for signal, and SOS and Finish as buttons. iOS ends a Live Activity after 8 hours, so a longer walk has to start a new one.
- P1 · **SOS that works blind** (*idea*): big, held for a second instead of confirmed, answers with a vibration and says in words "the team knows" only when it is true. iOS has no vibration at all in the app today.
- P1 · **A report in one hand** (*idea*): the camera opens at once, the place is there already, one tap for the kind, send. Text and the rest can come afterwards.
- P2 · **"I have searched this area" at the end of a task** (*idea*): done, partly, or could not get in (fence, water, too thick), with one tap each. The team sees at once what has to be repeated.
- P2 · **Take me there** (*idea*): an arrow and the distance to the task, the edge of the area while walking in it, and a warning when leaving it. On foot in a wood street navigation is of no use.
- P2 · **Speak instead of typing** (*idea*): a voice message in the chat and in a report, for gloves and rain, written out as text on the phone if it can.
- P2 · **Teams of two or more** (*idea*): one phone records for the group (the number of people is asked already), everybody is listed by name, and the group gets one task. "Don’t go alone" is only a sentence today.
- P2 · **Quick starts of the phone** (*idea*): a widget and shortcuts for "Start searching" and "SOS", the Action button and Siri on iOS, a tile in the quick settings on Android.
- P3 · **On the wrist** (*idea*): Apple Watch and Wear OS with the walk, the next task and SOS.
- P3 · **More languages** (*idea*): first English and the neighbours of Hungary; the reports and the chat can be translated on the phone.
- P2 · **Gloves, rain, sun** (*idea*): the main buttons of a walk at least 56 to 60 points high, nothing important only by swiping, and a high-contrast look for bright sun. SOS and Finish far from each other.
- P2 · **For the night** (*idea*): a dark red look during a walk that spares the eyes, the torch with one tap, and the screen dims by itself in the pocket.
- P2 · **A task runs out** (*idea*): whoever takes one and does not start in 30 minutes is asked, and then it is free again. Otherwise a taken area that nobody searches looks like it is being done. Other volunteer platforms limit it too.
- P2 · **Is it here already?** (*idea*): before a new request or report is sent, the app shows similar ones nearby: "Is it this one?" One tap adds to it instead of making a second.
- P2 · **Meeting point with everything** (*idea*): where, when, parking, who receives people, what to bring; arrival with one tap or a QR code there, so that people without the app are counted too.
- P2 · **Undo everywhere** (*idea*): after deleting, rejecting, closing and sending a call, a few seconds of "Undo" instead of a question before it. The question stays only where it cannot be undone.
- P3 · **In the car** (*idea*): opening the task in the navigation the person uses, and only that. No page of our own for the car.

## 3. Filtering and finding

There already, on all three: filter by kind and state, by a drawn area (rectangle, circle, outline), the lists follow the filter and say how much it hides, a search over everything, the legend that is a filter too on big screens, an opened marker shows even if the filter hides it.

- P2 · **More ready-made filters** (*idea*), if somebody misses one: "Nobody took it yet", "Only what is dangerous" for the team too. There are three now for each, and no more than that should be in sight at once.
- P2 · **Filter by time:** the last hour, today, since I last looked (*idea*).
- P2 · **Search and filter are one thing.** What is typed in the search field narrows the map and the lists too, together with the kinds and the area; one button clears all of it (*idea*).
- P3 · **Own filters can be saved** with a name by the team, and shared with the other members of the team (*idea*).
- P1 · **Searched ground hardly shows on a green forest** in the light map: walked once it is a pale green on pale green. Another colour or an outline, on all platforms alike.
- P1 · **Every number is a filter** (*idea*): a tap on "69 reports to check" or "150 searching" shows exactly those on the map and in the list, and the filter stays until it is taken off.
- P2 · **What the filter hides is always said** (*idea*): one chip for each thing that is filtered, over the map, each with an x. There is one for the area and one for a found person; kinds only change the icon of the layers button.
- P2 · **Sort the lists:** nearest, newest, most urgent (*idea*). The phone remembers it for each list.
- P2 · **Offers by what they can do and how soon** (*idea*): dog, drone, four-wheel drive, boat, first aid, languages; free now or from when; how far away. "Tea" also finds food.
- P2 · **Bad spelling and missing accents still find it** (*idea*): "kovacs" finds "Kovács"; to be checked in all three.
- P3 · **Time slider** (*idea*, also in the roadmap): how the search went, hour by hour, for the handover to the next shift.
- P2 · **Questions in one's own words** (*idea*): "dog within 5 km free now" or "reports with a red jacket since noon" becomes a filter that can be seen and changed. By simple rules on the phone first, without sending anything anywhere.
- P2 · **Filter by who has to act** (*idea*): me, my group, anybody in the team, nobody. A report or a request can be given to one member of the team, who gets it in "Mine".
- P2 · **A filter is a link** (*idea*): what I see now, sent to another member of the team, opens the same for them.
- P3 · **The list beside the map moves with it** (*idea*): a switch "only what is on the screen", for whoever looks through the map piece by piece.

## 4. What matters now, to whom

- P2 · **What one has to know about the missing person, what is left** (the chips themselves are done, see Done): the filter of the list of searches for the super admin, how urgent it is, suggested places and first tasks by the chips; the picture made for sharing does not say yet "Do not approach". The privacy notice should name them, and a lawyer should read it. An own chip stays with its search: offering it in another one would tell strangers something about somebody's health.
- P2 · **The first screen of a searcher, what is left:** the nearest free area as a suggestion next to Search.
- P2 · **The first screen of the team, what is left:** searchers without signal in the same list. The rest is done, see Done.
- P2 · **Where nobody has searched yet** is shown to the team by itself, with a suggestion for the next area (*idea*).
- P2 · **Moderation against noise, what is left:** both apps have muting, deleting all somebody wrote, the rules of the chat and the reports, a pinned message, several reports at once and merging similar ones; to be checked on all of them against `docs/api.md`, "Against noise". Calls for help and "found" always get through to the team.
- P2 · **The first hours, as a list** (*idea*). When a search is started, the team gets a short list to tick off: call 112, a photo and the clothes, ask the hospitals (again every 4 to 6 hours), cameras nearby, look through the house and the garden once more, keep a place clean for the search dog. Experts name these again and again, and a family under shock forgets them.
- P2 · **Suggested places to search first** (*idea*), by who is missing: small child, older child, person with dementia, hiker, somebody who may harm themselves. Rings around the last place with a short text on where such people are usually found. In one study people with dementia were on average 0.9 km from where they were last seen, other older people 2.6 km; the advice is to look first in the inhabited area, and after about 12 hours very closely in the hidden, natural places within 1.6 km. Only from published numbers, with the source, and as advice, never as an order.
- P1 · **Protect the traces** (*idea*): before the first walk one screen with three sentences: do not touch, photograph, tell the team; and the team can close an area "for the dog" or "for the police" so that nobody walks in (the zone "no entry" exists; this is about offering it at the right moment).
- P2 · **Handover to the next shift** (*idea*): one page that writes itself: what was found out, what is being searched, what is open, who is outside, what is dangerous. It can be shared and printed.
- P2 · **How well was it searched** (*idea*). Today ground is searched or not. Professionals count the chance that the person would have been seen: how close together people walked, how thick the wood is, day or night. A simple version: once, twice, thoroughly, in three shades, and "thick" or "dark" makes it count for less.
- P2 · **Everybody back?** (*idea*): when the search ends or it gets dark, the team sees who is still outside, asks them with one tap, and those who do not answer stay at the top.
- P2 · **Weather and dark as a warning** (*idea*): cold night, storm, an hour to sunset; to everybody who is outside, not only as a line in the details.
- P2 · **What have I missed** (*idea*): whoever comes back after hours reads three to five lines on what is new since then.
- P2 · **The same sighting from many people** is offered for merging by itself, by time and place (*idea*). Merging by hand exists.
- P3 · **A digest for the family** (*idea*): twice a day in calm words what was done. No rumours, nothing unchecked, and it can be switched off.
- P1 · **How urgent is it** (*idea*): a few questions when a search is started (age, health, medicine, weather, clothes, how long, alone or not) give "at once", "soon" or "look into it first", with what follows from it. Rescue services in New Zealand and the USA use such a form. It is advice to call 112 at once, never a reason not to.
- P2 · **How sure is it** (*idea*): a sighting gets two marks from the team, how reliable the person is and how likely it is (time, direction, photo). On the map a sure one looks different from a rumour, and the way from one sighting to the next is drawn with the time.
- P2 · **The quick places first** (*idea*): when a search starts, the app offers as first tasks the paths, waters, sheds, bus stops and favourite places around the last place (from the map data), and people to watch at the points where somebody would come out. Professionals begin like this, not with whole areas.
- P2 · **Calling out, and being quiet** (*idea*): the team can start "everybody call the name, then two minutes of silence" at one time for all who are outside, with a countdown and a vibration.
- P2 · **The person can answer** (*idea*): with a phone that is on, the missing person gets a text with a link: "Are you all right? Touch here", which sends only their place, only to the team. Texts cost money and need a provider; to be talked over with the police.
- P2 · **Against rumours and bad words** (*idea*): "What we know" is one page kept by the team, with the time of the last change; guesses about the family or about a culprit can be reported with one tap and disappear until the team has looked.
- P2 · **Against fraud** (*idea*): a warning beside the phone number that nobody has to pay for information, the number of the family not in public but behind a form, and shared links whose text cannot be changed into something else later.
- P2 · **After it was hard** (*idea*): whoever found somebody dead, and whoever was near, gets a quiet message with where to turn and one person of the team who asks a few days later. Not finding anybody is hard too. The numbers of helplines for each country from the settings.
- P3 · **What we learned** (*idea*): two weeks after a search three questions to everybody who took part, and the answers together for the team.

## 5. Simpler

- P2 · **Go through every screen again and take things out,** once strangers have tried it. For each button: who presses it, how often, is there another way to the same thing. Keep one way. Write the list of what was removed here. Removed so far: the counters of the team (a list of decisions instead), Announcement from the panel (it is in the menu of the team), the separate row for New task; from the profile everything about the account itself (e-mail, password, devices, signing out, one's data) to a page "Account". The settings of a search were looked at and are short enough, so is the list of tasks; from the details of a searcher the large pictures of every report (five short lines, a tap opens one) and the empty list.
- P2 · **One word for one thing,** in the texts of all platforms (`shared/texts/hu.json`): task, request, report, offer, announcement, SOS. "Help" was used for too many of them.
- P3 · **The code too:** `Search.swift`, `Search.kt` and `views.js` have grown large. Cut them along the screens while working on them, not in one big change.
- P3 · **Guide:** a very short introduction for searchers and a hands-on one for the team is in both apps; the web has none yet. If a screen needs explaining, first make the screen simpler.
- P2 · **One thing open at a time, one way back** (*idea*): every page closes with the same gesture and in the same place, and closing never loses what was typed.
- P2 · **A simple mode for the searcher** (*idea*): until somebody belongs to the team, only four things: map, Search, Report, SOS. All the rest is behind "More".
- P2 · **Large text and screen readers** on every main path (*idea*): the biggest letters, VoiceOver and TalkBack, contrast in the sun. Android has nothing of its own for large letters yet.
- P2 · **Good settings instead of questions** (*idea*): for each question the app asks, is there an answer that is right for nine in ten? Then do that, and let it be changed later.
- P2 · **Empty pages say what to do** (*idea*), with one button, instead of "nothing here yet".
- P2 · **Watch five strangers use it** (*idea*): tell them only "somebody is missing, help", and count where they stop. An elderly person and somebody on a cheap Android phone among them.
- P3 · **Numbers without spying** (*idea*): how many started a search after opening the link, how many reports were given up half way; counted on the server only, without persons.
- P1 · **One screen for one thing at the start** (*idea*): from the shared link to walking in under a minute, without an account, measured on a phone that has never seen it. Every question that can wait comes later.
- P2 · **The first screen fits the role** (*idea*): family, searcher, member of the team, and somebody who only looks each see their own start, and nobody sees switches that do nothing for them.
- P2 · **Short texts** (*idea*): no explanation longer than two lines; every text on the main paths read aloud once. If it sounds strange, rewrite it.
- P2 · **A family that can’t do this now** (*idea*): one button "somebody else should run it" gives the search to a person they trust, and the family only sees the summary.

## 6. Bigger things, after the above

- P2 · **Super admin** (today: operator). Must never need a developer: search and ban people on the whole site, sign them out, delete profiles and content, reset passwords, manage every search, complaints, announcements for everybody, settings, backups, server state, and a log of all this that cannot be edited.
- P2 · **Map layers from the team:** upload (GeoJSON, KML, GPX) or draw, for example where the flood is. Admins choose the colour, who sees it, and whether it always shows, can be hidden, or is off at first.
- P3 · **Zones, later:** call the volunteers inside a circle, no signal here, a time from when to when a zone counts, and for disasters flood, fire, evacuation and places to work, together with the map layers of the team.
- P2 · **Crash reports through Firebase**, with consent under the GDPR. No usage analytics.
   - Nothing is sent, and no Firebase identifier is made, before the person says yes. Not ticked in advance, and it can be changed later in the profile.
   - It was asked whether crash reports can be compulsory. Consent that is forced is not valid, and Crashlytics stores an identifier on the phone, so the plan is to ask for it too. Apple and Google Play collect crashes by the choice made in the phone's own settings, which needs nothing from us.
   - Never in them: names, places, texts, anything about the missing person.
   - The privacy notice and the store forms have to say the same. A lawyer should read it before a public release.
   - Must stay optional for whoever runs their own server.
   - *Built into both apps, but switched off in every build until the privacy notice tells about it (`TELEMETRY` build settings).*
- P2 · **Links that open the app** (iOS universal links, Android app links). A shared search, an invitation, a password reset or a notification opens the right page in the app if it is installed, otherwise the web page, as today.
   - Server: `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`, with the app ids from settings, so that every operator can use their own build.
   - Apps: the address of the server as an associated domain and a verified intent filter, both from the build setting. The paths `/s/…` and `/join/…` are understood already.
   - Needs the final public domain on the normal https port: Apple fetches the file from there, so it can't be tried on the private test address.
- P2 · **Work with the police and the rescue teams** (*idea*): a read-only link for the officer in charge that ends by itself, the areas in the formats their tools read (GPX exists; GeoJSON and KML too), and a printed map with a grid for those without the app.
- P2 · **Sharing that brings the right people** (*idea*): the poster and the post say what is needed now ("dogs and people on foot, until dark, meet here"), and change by themselves to "found, thank you" so that old posts stop calling people out.
- P2 · **Privacy after the search** (*idea*): photo, name and health data leave the public page at once when it is closed, and the family can ask for everything to be deleted with one button.
- P2 · **Take everything back once somebody is found** (*idea*): the team gets a list of where the link and the poster were shared, with a ready text "found, please delete this", and the person who was missing can ask with one link for their data to be deleted. Being lost is not a crime, and the name should not be found for years because of it.
- P2 · **A second step at sign-in for the team and the super admin** (*idea*): passkeys. An account of the team sees phone numbers and places of hundreds of people.
- P2 · **Who has looked at what** (*idea*): opening health data, phone numbers and the exact place is written into the log, and the team can see it.
- P2 · **Agreements with those who do this already** (*idea*): Hungarian Red Cross, rescue dog and mountain rescue teams, police, the 116 000 line. Show it to them early and ask for one real exercise together; the field test can be this.
- P3 · **Sightings without the app** (*idea*, also in the roadmap): by SMS or by phone, typed in by the team in one short form.
- P3 · **Drone and camera pictures** (*idea*): many pictures at once, laid on the map by their place, looked through by volunteers at home; two people have to see each one. Any automatic hint only as a hint.
- P3 · **A helper that writes the summary** (*idea*): from reports and chat, for the handover, with links to where each sentence comes from. Only if the operator switches it on, and never a decision.

## Later, or waiting for a decision

- **Disasters** (flood, fire): an event type beside the missing person, large groups with shifts, several sites, check-in and check-out, equipment, "leave the area now".
- **White label**: name, colours, icons, texts and server address from settings.
- A **practice search** with made-up data, so that the team can train without risk.
- Sign in with Apple and Google. Needs the server side first.
- Google Maps on Android. Needs billing on the Google project.
- Reporting and blocking people, which the stores require (part of moderation and super admin).
- **New promo video: on hold** until the apps have been tidied up, because much will still change. The old one shows neither the apps nor what is new. Screen recordings of the iOS app and of the control centre on the web, cut together; recorded only after parts 1 to 5, so that it is not out of date at once.

## Done

- Android with the list beside the map (29 December 2026): the way back no longer slips above the edge after a walk, and long names under the buttons are not cut off.
- In the chat on Android a call for help stands above the messages and no longer covers the newest one (29 December 2026).
- The first screen of a searcher (29 December 2026): above the buttons what the team has announced, when and where the person was last seen, and their clothes; a tap opens all of it, and the details below do not repeat it. An announcement during a walk shows up beside the clock. "Help in another way" became one of the small buttons. On all three.
- Photos and videos with a report (29 December 2026): up to 6, a video up to a minute, on iOS, Android and the web. The report goes first and the files follow by themselves. The apps make videos small; the server wipes the place and the device from all of them. The Join button stays above the keyboard.
- The map without signal on iPhone (29 December 2026): an opened search saves the open map 5 km around (OpenFreeMap, about 70 pieces, 2 MB), and the app draws it under everything else while neither the server nor a map can be reached. Seen on the simulator with the switch forced; the loss of signal itself was not tried.
- A smaller panel for the team (29 December 2026): New task, Report, Chat and SOS are one row, Announcement is only in the menu of the team. On all three.
- Notifications by weight (29 December 2026): the team gets one line for everybody who has gone silent ("No signal from 6 people…"), at most once in ten minutes, and the bell says how it is now; a decided report, somebody let in, checked ground and a finished request leave the bell of the team; what waits for an answer, what somebody promised and what is urgent and new stands first. On the server, so all three have it.
- Ready-made filters (29 December 2026): the map button offers "Waits for a decision", "New in the last hour" and "No signal" to the team, "Near me" (2 km), "Mine" and "Dangerous places" to everybody else, each with its number, and only if there is something to show. The map jumps there, the filter follows what happens, one tap takes it off. On all three.
- SOS and reports quicker (29 December 2026): Send is always in sight, nobody has to scroll for it; a photo is enough for a report, words are not needed then; the camera comes before the text. On all three.
- The first screen of the team (29 December 2026): instead of four counters the things themselves, the most urgent first: calls for help, "found", requests nobody took, dangers and sightings, other reports, who asks to join. Reports and people are decided right there, three are shown, the rest with one tap. On all three.
- Pages of reports (29 December 2026): how far it is, the way there right after the decision, "New task here" for the team; on a tablet the opened report comes first. A deleted picture is gone before the answer goes out.
- Whoever has taken something on sees only that (29 December 2026): the task, the way there, done, report, chat, SOS, and on the map themselves, the goal, dangers and the meeting point; "Show everything" brings the rest back. At a big screen the team keeps everything. Pushes that can wait are held back: messages are in the chat, the rest behind the bell. Nobody is told any more that they themselves need help.
- The crash on iPhone when a page opens (28 December 2026): reproduced by typing in Find and tapping what was found. The new page opened while the old one was closing with its keyboard. Now a page is always gone before the next one comes.
- `tools/walk.mjs`: plays through ten main paths in the real app on iPhone and Android, and looks on the server whether everything arrived (28 December 2026).
- Whoever has to join first gets what they asked for right after it, without a second tap (28 December 2026).
- Android: opened again from a link or a notification, the app could lose its connection for good and load for ever, because the old window stopped after the new one had started (28 December 2026).
- What one has to know about the missing person, as chips (28 December 2026): condition and behaviour for the team, only instructions for searchers; danger to others, set by an admin with the source, warns everybody, calls back who is out and stops new walks and calls for volunteers. Server, web, iOS, Android, poster, backup.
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
