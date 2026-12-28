# Backlog

What was asked for and is not finished. Whoever finishes something moves it to **Done** with the commit. Order = order of work. Everything goes into iOS, Android and, where it makes sense, the web.

## In progress

1. **Guide**: a very short introduction for searchers at first use, and a hands-on one for the team that opens each function. Both can be opened again. The team's one is also the description of what a moderator does. *In both apps; the web comes later.*

## Next

2. **Moderation against noise.** The point gets lost when everybody writes and reports. The team can mute one person (chat and reports separately, for a time), delete all they wrote, slow the chat down or let only the team write, pin messages, limit reports per person, merge and bulk-handle similar reports. Calls for help and "found" always get through to the team.
3. **Apply as moderator** when offering help. One tap of the team accepts it, without a link. The team can take rights away too. An admin can only be changed by an admin.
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

- Private messages between the team and one helper, and the notification centre behind the bell (server `da645a3`)
- Test builds for Android through Firebase App Distribution, like TestFlight on iOS
- SMS beside the call button (`0267f79`)
- Finding somebody for a task: the app asks the nearest people (`e53d868`)
