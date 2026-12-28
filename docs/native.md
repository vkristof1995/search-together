# Phone apps

Two native apps, `ios/` (Swift, SwiftUI) and `android/` (Kotlin, Jetpack Compose), for the same server. No shared framework: they share the [API](api.md), the [privacy rules](privacy.md), the texts and the test cases.

## Why

A web page can only record while it is open and the screen is on. An app records **with the screen off, in a pocket**, and that is the reason for it. The web page stays: most volunteers arrive through a link and must be useful within a minute.

## First version

1. List of searches, one search with its details and call buttons
2. Join by name or anonymously, accept the terms, sign in, delete the profile
3. Map with the place last seen, covered ground, areas, people, my position; map and satellite
4. **Recording a walk in the background**, also without signal, uploading later
5. Report with photo and place, SOS, "I found them", offering help, chat, taking areas and tasks
6. An outbox for everything written without signal
7. Links `/s/:id` and `/join/:code` open in the app
8. English and Hungarian, light and dark, large text, screen readers

Both apps can also run a search: drawing areas, checking reports, invitations and roles, settings, closing and backup. On tablets, unfolded phones and wide windows the panel, the map and the chat stand side by side. Printing paper maps stays on the web.

## Rules

- One screen answers one question. The main button is "Start searching"; the emergency number is always one tap away.
- **Location only while recording, while the person is available to the team, or while they are on the way after accepting a request** (they turned that on themselves, and turn it off in one tap: on the home page, in the search, on Android in the notification too). Never ask for "Always". While somebody only waits, the phone measures rarely (iOS: to about a hundred metres, Android: once a minute) and only the newest place is sent, never a queue. iOS: "While using the app" with the background location mode and the blue indicator. Android: a foreground service of type `location`, started while the app is visible, with a notification that shows it is on and can stop it. Say why before the system asks.
- Points are on disk before they are uploaded. Killing the app, restarting the phone or an empty battery must not lose a walk. When the app opens again, it continues or offers to finish it, and says so if there was a gap.
- Honest about GPS: show when the signal is lost or permission is missing. Never show ground as covered when it was not.
- No analytics, no advertising, no crash reporting service. Nothing goes to third parties except map tiles and, for those who turn them on, notifications through Apple or Google.
- Ask for notifications once, at the first start, if the server can send them. After a yes the phone is signed up as soon as there is a profile, and again whenever a new sign-in ended the old subscription (`GET /api/me/push`). What to hear about is still chosen for each search. Which Firebase project to use comes from the server (`push.android` in `/api/config`).
- The map is the phone's own on iOS (MapKit). Android draws the map of the web page (`public/js/style.js`) with MapLibre Native. Everything about a search is drawn in `MapView.swift` and `MapPane.kt`, and nothing else knows which map is behind it.
- The server address is a build setting. The default is a local server; addresses of real servers do not belong in this repository.
- Texts: the English text is the key. Translations, colors and the icon are in `shared/` and every build generates what it needs from there.
- Plain HTTP is allowed for a local server in debug builds only.
- Few dependencies. The logic (geo, queue, live updates, access) is separate from the screens and tested without a device.

## Development

Never develop against a live server. Run your own:

```
DATA_DIR=./data-dev PORT=8480 npm start
npm run demo -- --base http://localhost:8480 --key "$(cat data-dev/admin-key.txt)" --walk 600
```

The iOS simulator reaches it as `http://localhost:8480`, the Android emulator as `http://10.0.2.2:8480`.

Done means: the tests pass, both apps were played through on a simulator against the demo searches, and a simulated walk with the screen locked and the network off arrived on the server afterwards. Battery use and recording in a real pocket can only be judged on real phones.

## Before publishing

- [ ] Field test on real phones, old ones too
- [ ] The privacy notice (`public/js/legal.js`) describes background location; `TERMS` changed
- [ ] Developer accounts of the operator, store texts and privacy forms
- [ ] Reporting and blocking people in the chat, which the stores require
