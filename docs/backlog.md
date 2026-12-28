# Backlog

What was asked for and is not finished. Whoever finishes something moves it to **Done** with the commit. Order = order of work. Everything goes into iOS, Android and, where it makes sense, the web.

## In progress

1. **Private messages** between the team and one helper, in the app and with a notification that can be answered in place. SMS and call stay beside it. *Server and web done, apps to be tried against it.*
2. **Notification centre** behind the bell, in a search and on the home page: announcements, requests that can be answered, everything important; a second tab with all messages. *Server and web done, apps to be tried against it.*
3. **Guide**: a very short introduction for searchers at first use, and a hands-on one for the team that opens each function. Both can be opened again. The team's one is also the description of what a moderator does. *In both apps; the web comes later.*

## Next

4. **Test builds for Android through Firebase App Distribution**, like TestFlight on iOS.
5. **Moderation against noise.** The point gets lost when everybody writes and reports. The team can mute one person (chat and reports separately, for a time), delete all they wrote, slow the chat down or let only the team write, pin messages, limit reports per person, merge and bulk-handle similar reports. Calls for help and "found" always get through to the team.
6. **Apply as moderator** when offering help. One tap of the team accepts it, without a link. The team can take rights away too. An admin can only be changed by an admin.
7. **Super admin** (today: operator). Must never need a developer: search and ban people on the whole site, sign them out, delete profiles and content, reset passwords, manage every search, complaints, announcements for everybody, settings, backups, server state, and a log of all this that cannot be edited.
8. **Map layers from the team**: upload (GeoJSON, KML, GPX) or draw, for example where the flood is. Admins choose the colour, who sees it, and whether it always shows, can be hidden, or is off at first.
9. **Analytics and crash reports through Firebase**, with consent under the GDPR.
   - Nothing is sent, and no Firebase identifier is made, before the person says yes. Two separate choices, neither ticked in advance, both can be changed later in the profile.
   - It was asked whether crash reports can be compulsory. Consent that is forced is not valid, and Crashlytics stores an identifier on the phone, so the plan is to ask for it too. Apple and Google Play collect crashes by the choice made in the phone's own settings, which needs nothing from us.
   - Never in either: names, places, texts, anything about the missing person.
   - The privacy notice and the store forms have to say the same. A lawyer should read it before a public release.
   - Must stay optional for whoever runs their own server.

## Later, or waiting for a decision

- **Disasters** (flood, fire): an event type beside the missing person, large groups with shifts, several sites, check-in and check-out, equipment, "leave the area now".
- **White label**: name, colours, icons, texts and server address from settings.
- A **practice search** with made-up data, so that the team can train without risk.
- Sign in with Apple and Google. Needs the server side first.
- Google Maps on Android. Needs billing on the Google project.
- Reporting and blocking people, which the stores require (part of 5 and 7).
- To try on real phones: long recording with the screen off, answering a request from a notification, foldables.

## Done

- SMS beside the call button (`0267f79`)
- Finding somebody for a task: the app asks the nearest people (`e53d868`)
