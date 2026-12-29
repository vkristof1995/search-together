# API

What a client of the server needs to know. The web page, the iOS app and the Android app all use this. `server/app.mjs` is the source of truth; `public/js/` shows it in use.

## Basics

- JSON in, JSON out. Times are milliseconds since 1970, positions are `lat`/`lng`, polygons are `[[lat, lng], …]` (3–100 corners, max. 10 km²).
- **Signing in is a cookie** called `st` (HttpOnly, one year). There is no token header. Keep it across restarts, in protected storage. The device name in the profile comes from `User-Agent`.
- Do not send an `Origin` header, or make it match the host.
- Errors: `{ "error": "English text with {field}", "params": { "field": "name" } }`. The English text is the key of the dictionary in `shared/texts/hu.json`; translate it, then fill in the parameters (translate their values too).

| Code | Meaning | What to do |
|---|---|---|
| 401 | Not joined yet | Show the join form |
| 403 | Not allowed, or waiting for approval | Show the message |
| 404 | Gone, or never existed | Leave the search |
| 409 | Conflict, for example the search is closed | Show the message |
| 410 | This walk was ended: the search was closed, the person was banned, or went on with another phone. The message says which. Points from before another phone took over are still accepted | Stop recording |
| **428** | The current terms are not accepted | Show the terms, then try again |
| 429, 5xx, no answer | Temporary | Keep it and try again later |

Anything else in the 4xx range is final: do not resend it. An unknown answer never means that something was stored.

## Sending twice is safe

`POST` of sessions, pins and messages takes `once`: a random string of at least 12 characters, created when the user taps and kept with the item. Sending the same key again does not store it twice.

Things recorded without signal carry `late`: how many milliseconds ago they happened, calculated when sending. Up to 3 days (`grounds`: 60 days).

A photo can be attached once. If the answer to a request with a photo is lost, sending it again with the same `once` is still safe.

## Who I am

| | |
|---|---|
| `GET /api/config` | `terms` (version to accept), `grid` (how fine the covered ground is stored, see `cells`), `httpsUrl`, `mail`, `operator`, `push` (what this server can send to: `web` is the public VAPID key, `ios` is true, `android` holds the Firebase options the app starts with), `found` (people found so far: approved searches closed as found, without samples, also after their deletion) |
| `GET /api/me` | Profile; `id: null` when not joined. `terms: false` means they have to be accepted |
| `POST /api/me` | Join or edit: `{ name \| anon: true, phone?, avatar?, terms }`. Always send every field: what is missing is cleared |
| `POST /api/me/terms` | `{ terms }` |
| `POST /api/me/push` | Sign this device up for notifications: `{ kind: "ios", address: <token>, sandbox, lang }`, `{ kind: "android", address: <token>, lang }`, or `{ kind: "web", address, p256dh, auth, lang }` from the subscription of the browser. Send it again when the address or the person changes |
| `DELETE /api/me/push` | Sign this device out |
| `GET /api/me/push` | Whether this device is signed up, and `nearby` |
| `POST /api/me/nearby` | `{ lat, lng, km: 10\|25\|50\|100 }` to hear of new searches and requests for help near a place, `{ km: null }` to stop |
| `GET /api/me/data` | Everything stored about me |
| `DELETE /api/me` | `{ password }` if registered |
| `POST /api/register` | `{ name, email, password, terms }`; turns the current guest into an account |
| `POST /api/login`, `/api/logout`, `/api/forgot` | `{ email, password }`, –, `{ email }` |
| `GET, POST /api/links/:code` | Look at, then use an invitation or device link (`/join/:code`). `kind`: `invite` (to one search, with `role`), `operator` (the whole site, needs an account), `device`, `reset`, `verify` |
| `GET, POST /api/operators`, `DELETE /api/operators/:id` | For operators (`admin: true` in the profile): list them, make an invitation (`code`, once, 24 hours), remove one |

The terms themselves are the pages `/terms` and `/privacy`.

## Searches

| | |
|---|---|
| `GET /api/overview` | List of searches |
| `GET /api/cases/:id` | Everything about one search except the two lists below |
| `GET /api/cases/:id/cells` | Covered ground: `[[x, y, passes, t], …]`, squares of a Mercator grid with `grid` squares around the world (see `/api/config`). Do not draw them with another `grid` |
| `GET /api/cases/:id/searchers` | People on the ground |
| `GET /api/cases/:id/weather` | |
| `GET /api/cases/:id/thanks` | What everybody did together, once somebody was found alive: `{ mine: { meters, ms, walks, reports }, total: { helpers, meters, ms, km2, reports }, people: [{ name, avatar, meters, mine }] }`. Only for those who helped and the team, who have `thanks: true` in `case`; 404 for everybody else. `people` leaves out anonymous helpers, and is empty for those who may not see who searches |
| `POST /api/cases/:id/status` | `{ status, outcome?, backup? }`, status: `found`, `closed` or `active`. The team closes, admins reopen. `outcome`: `alive` with `found`, `dead` with `closed`. Only the team can read it, in `settings.outcome` |
| `POST /api/cases/:id/join` | Ask to be approved, in a protected search |
| `GET /api/cases/:id/stream` | Live updates, see below |

`GET /api/cases/:id` returns `case`, `role` (`admin`, `moderator`, `family`, `trusted`, `pending`, `blocked` or `null`), `can` (what this person may see: `details`, `place`, `health`, `people`, `ground`, `reports`, `chat`), `pins`, `areas`, `tasks`, `grounds`, `zones`, `offers`, `resources`, `messages`, `team`, `stats`, `settings`, and `mine`: ids of my running walks. Before joining there is also `can.join`: true when a visitor would see searchers or reports after joining, so say that, with a button. **Build the screen from `can`, never from guesses**: the server has already removed what must not be seen. With `case.vague` the place is only a rounded area; never draw it as an exact point. A closed search may have an empty name.

In a new search the common chat is off: `settings.chat` is 3, so `can.chat` is false for everybody but the team. Show the common chat only when `can.chat` and, for the team, `settings.chat < 3`; the team’s own channel, announcements and private messages do not depend on it. To turn it on, send `chat` 1 (joined) or 2 (approved) to `/settings`; leave `chat` out when one of the three presets is chosen.

`case.facts`: any other details about the person, `[{ label, value, photo, staff }]`, in the order to show them. `label` 1 to 100 characters, `value` up to 2000, `photo` from `POST /api/photos` or `null`; one of `value` and `photo` is needed; at most 50. `POST /api/cases` and `PATCH /api/cases/:id` take the whole list: left out, nothing changes; `[]` removes all. With `staff: true` only the team gets it. The list is empty for those who have not joined, and for those who may not see the exact place.

A person who opened the link of one search (`/s/:id`) sees that search only, without a way to the list. This is on purpose: people must not mix up the searches.

## Recording a walk

1. `POST /api/cases/:id/sessions` `{ mode: foot|dog|bike|car, people, once, late }` → `{ id }`. It ends any other walk of the same person. `car` is only accepted from older apps: the drive is on the route, but no ground counts.
2. `POST /api/sessions/:sid/points` `{ now, battery, points: [{ lat, lng, acc, t }] }` → `{ meters, every }`. At most 500 points at once, oldest first. `now` is the phone's clock when sending; the server corrects a wrong clock with it. `battery` is a whole number or `null`. Wait at least `every` milliseconds before the next upload; it grows with the crowd and with the load of the server, up to 120 000, and is a little different for everybody. A server that is still overwhelmed answers **503 with `Retry-After`** (seconds, 30–120) to this address only: keep the points and wait that long. After any other temporary error wait longer each time, up to two minutes, with some randomness.
3. `POST /api/sessions/:sid/stop`

Keep a point after 5 seconds or 8 meters. Distance is counted by `walked()` in `public/geo.js`: only once the walker is at least 10 m, and more than the accuracy of both points, away from where it was last counted, so standing still adds nothing. Points already received are ignored, so resend after a lost answer. Write every point to disk before anything else, and upload whole walks in the order they were made, even if a walk was finished without signal.

What counts as searched is in `public/geo.js`. Clients repeat it to colour the strip at once, also offline. `test/vectors/geo.json` holds cases with the expected result; every client has a test that runs them.

## Everything else that can be sent

| `POST /api/cases/:id/…` | |
|---|---|
| `pins` | `{ type, lat, lng, text?, photo?, staff?, tell?, state?, once, late }`; type: `sighting clue danger camera building meeting other sos found` |
| `offers` | `{ text, phone, lat, lng, ready?, late }`; one per person, a new one replaces it. `ready`: may be asked to go somewhere, see below |
| `messages` | `{ text?, photo?, lat?, lng?, staff?, once, late }` |
| `grounds` | `{ polygon, people, note, late }` |

**What the map shows** is decided by the team: `case.layers` holds for `heat`, `people`, `pins`, `jobs` (areas, tasks, needs), `needs` (who goes where, and what is needed), `offers`, `rings`, `zones` one of `on`, `off` (shown or hidden at first; everybody may change it on their own phone), `must` (cannot be hidden) and `team` (only the team gets it; what I took, reported or was asked to do still reaches me). A missing key is left to the client. `POST /api/cases/:id/layers` with the changed keys, `null` to leave it to the client again; for the team. For `heat`, `people` and `pins`, `team` is the same as `ground`, `people` and `reports` being 3 in `settings`, so only admins may switch it. `can.jobs`, `can.needs` and `can.zones` say what I get.

**Zones** are marked by the team for anything but searching: `zones: [{ id, kind, name, note, polygon, t }]`, `kind`: `danger`, `closed` (no entry), `likely` (they may be here), `base` (meeting point). `POST /api/cases/:id/zones` `{ kind, name, note?, polygon }` → `{ id }`, `PATCH …/zones/:id` with whatever changes, `DELETE …/zones/:id`; for the team only. A circle is sent as a polygon of 48 points. At most 100 km² (an area to search: 10 km²). They are visible to everybody who joined and has `can.zones`, `likely` only with `can.ground` too. A new danger is told to those who are searching within 3 km. The phone itself warns whoever walks into `danger` or `closed`; the server is not told.

`PATCH …/areas/:id` or `…/tasks/:id` with `{ status: "taken" | "done" | "open" }` takes, finishes or gives back a job. `PATCH …/pins/:id` `{ status: "done" }` settles my own SOS. `DELETE` works on my own pins, offers, messages and grounds.

**Ground that is wrongly shown as searched**, for example of somebody who only drove through. For the team only, and only while the search is active.

| | |
|---|---|
| `GET /api/cases/:id/walks` | `[{ id, user_id, name, mode, people, started, ended, meters, live, track, counts }]`, newest first, at most 2000. `ended`: the last position; `track`: from another device, added by `user_id`; `counts`: whether it counts as searched |
| `PATCH /api/cases/:id/walks/:walk` `{ counts }` | `false` takes the walk off the searched ground, also what it still records; `true` puts it back. Its route is kept, and what others walked at the same place stays |
| `POST /api/cases/:id/clear` `{ polygon }` | Takes off everything walked inside until now, at most 100 km². Answers `{ cells }`, how many squares went. It cannot be undone. Late points from before do not bring it back; what is walked there from now on counts. `grounds` marked by hand stay: `DELETE …/grounds/:id` |

Everybody gets the event `reload` then, because `cells` can only add squares. So nothing else has to be done, but the client must replace its squares with the loaded ones, not add to them.

`found` goes to the organisers only, unless `tell: true`. `state`: `alive`, `dead` or `unsure`; only the team and the sender ever get it, and unless it is `alive`, `tell` is ignored. Do not notify other volunteers in any other way: nobody should learn bad news from an alert.

## Finding somebody for what the team needs

Like a courier service, but everybody is a volunteer. The team only says what is needed and where (a *need*); the server looks for somebody (`server/dispatch.mjs`). Nobody has to take part in this to search.

1. The 20 nearest people who are available and fit get a request (an *order*) together, and 20 more every 3 minutes until as many accepted as the team needs (`count`; more are asked at once when more than two are needed). A no is replaced by the next person at once. There are 10 minutes to answer.
   At the same moment everybody else within the distance they set (10 km if none) gets a notification with the topic `nearby`, once for each request: whoever may see the request (`can.names`, `can.place`, `can.needs`), has notifications on and did not switch off `mine`; not relatives, not the team. It has no `order`; they answer with `take`.
2. When no such person is left, the last ones get 3 minutes, then others with notifications on are asked too: people who took part in this search, or asked to hear of people missing nearby.
3. **Several people may go.** When enough have accepted, the need is `taken` and nobody new is asked, but the others keep their request: `mine.others` says how many are going, and on a `taken` need they accept with `also`. A missed request can still be accepted while the need is `open`; it is sent once more after an hour, and whoever leaves three requests without an answer gets no new one for eight hours.
4. Whoever accepted is asked later whether they are still on it (`checking`): after 45 minutes and 2 minutes for each kilometre, then every hour, but not while they are recording a walk. No answer in 10 minutes: the team is told, and if nobody else is going, somebody is looked for. The need is done when everybody who went is done.

`needs` in the answer of `GET /api/cases/:id` and in the event of the same name: `{ id, kind, text, count, lat, lng, area_id, status, t, changed_t, mine }`. `status`: `open` → `taken` → `done`. `kind`: `''` for anybody, or a `label` in `public/help.js`. `mine`: my own request, `null` or `{ id, status, t, until, checking, others }` with `status` `sent` or `accepted`; `until` is `null` when I am late but may still accept. `going`: how many have accepted, without names. Everybody who joined and may see the exact place and the tasks gets all needs that are not `done`, with `mine: null` unless they were asked; nobody is notified because of that. Others get only the needs they were asked about. Of those with `mine` show the accepted one first, otherwise the newest. **They may have no offer at all, so take the request from here, not from `offers`.** The team also gets `people`: everybody who was asked, `{ id, status, t, changed_t, until, checking, name, avatar, phone, offer, lat, lng, at_t }`, with `status` `sent`, `accepted`, `declined`, `missed` or `done`, and `offer` the id of their offer if they are available.

An offer carries `ready`, `km` (how far from `base_lat`, `base_lng` they go, `null`: anywhere), `at_t` (when their phone last told where they are, or `null`; `lat`, `lng` is that place) and `order`: their last request with the fields of its need, or `null`.

| | |
|---|---|
| `POST /api/cases/:id/offers` | With `ready: true`: `lat`, `lng` is where I can help, and `km` how far from there: 5, 10, 25, 50, 100, or left out for anywhere |
| `POST /api/cases/:id/available` `{ on }` | I am available, or not any more. Off also takes back what I had accepted |
| `POST /api/cases/:id/here` `{ lat, lng }` | Where I am, while I am available **or have accepted a request**. Answers `{ every, going }`: wait that many milliseconds; `going`: I have accepted a request. While I only wait, that is five minutes, and the place is rounded to about a kilometre: **ask the phone for a rough place only, and round it before sending** (two decimals). After accepting, send the exact place at once and then every 15 seconds (up to 55 when the server is busy). Only the last place is stored, so send the newest one and never a queue. 410: stop. Not needed during a walk, its points do the same |
| `PATCH …/orders/:id` `{ status }` | My answer: `accepted` (also as the yes when `checking`), `declined` (also after accepting) or `done`. 404: called off. 410: settled. 409: enough others are going already; ask whether they want to go too, and then send `also`. Send `also` at once when the need was shown as `taken` |
| `POST …/needs` `{ kind?, text, count?, lat, lng, polygon?, area?, offer? }` | Team: what is needed here, and how many people (1 to 50, usually 1). `polygon`: an outline instead of a point, 3 to 100 corners `[lat, lng]`, at most 100 km²; `lat`, `lng` are then its middle, and the list gives it back. With `area` the text may be empty, and accepting takes the area. `offer`: ask this person first |
| `POST …/needs/:id/take` | I go, without having been asked, or after a no; the same as accepting, also when enough are going. Answers `{ id }` of my order, also when sent again. 400: I am on the way to another one. 404: gone, or not for me. 409: settled. Say before that the team will see where I am |
| `PATCH …/needs/:id` `{ status: "done" }` | Team: settled |
| `POST …/needs/:id/next` | Team: do not wait for whoever is on the way, ask somebody else |
| `DELETE …/needs/:id` | Team: call it off |

`POST …/orders` and `DELETE …/orders/:id` of the first version still work: a need with `offer`, and calling it off.

The person must see plainly that the team can see them, and be able to turn it off in one tap. Say it before they accept, if they are not available already.

## Notifications

`GET /api/cases/:id/follow` → `{ topics: [{ id, on }] }`, `POST` with `{ topics: [ids] }` chooses. Only the topics somebody may choose are listed; hide the ones the client does not know. The topics and the usual choice for each role are in `server/notify.mjs`.

Whoever has said yes to a request, or has taken an area or a task, gets no push about `tasks`, `progress`, `reports` and `chat` until they are done. The messages wait in the chat, the rest in the notification centre.

A notification carries `url` (`/s/:id`): open that search when it is tapped. If it is about something, the url is `/s/:id?about=kind.id`; show that thing then. Kinds: `need`, `offer`, `pin`, `area`, `task`, `zone`, `ground`, `walk` (a session), `join` (a user), `notice`, `chat`, `team_chat`. New ones may come: ignore what you do not know. Android uses two channels, `urgent` and `news`; the app creates them.

A request can be answered from the notification, without opening the app: `PATCH /api/cases/:case/orders/:order` with the chosen status. If that fails, open the search. The notification names its buttons with `category`: `accepted-declined` ("I’m going", "I can’t") or, for "Are you still on it?", `accepted-done` ("Still on it", "Done"). Whoever accepts there although somebody else was faster gets 409 and a new notification that asks whether to go too, with `also-declined` ("I’m going too", "I can’t"): on 409 do nothing else.

- iOS: `aps.category`, with `case` and `order` beside `url`. The app registers the three categories. None of the buttons needs to open the app.
- Android: only a notification made by the app can have buttons. An app that can do it says `actions: true` in `POST /api/me/push`, and then gets such a request as data only: `{ url, title, body, tag, case, order, category }`. Everything else still arrives as before.

## Against noise

For the team only. Calls for help and `found` are never held back by any of this, nor is the private conversation with the team.

| | |
|---|---|
| `POST /api/cases/:id/mutes` `{ user_id, chat?, pins? }` | Hours from now for the common chat and for reports (`pins` and `grounds`), 0 ends it, at most 720. What is left out stays. 409: they are in the team |
| `DELETE /api/cases/:id/people/:user/posts` | Deletes all they wrote in the common chat, and what they reported and the team has not confirmed. Answers `{ messages, pins, grounds }`, how many. It cannot be undone |
| `POST /api/cases/:id/rules` `{ team?, slow?, reports?, pinned? }` | Only what is sent changes. `team`: only the team writes in the common chat; `slow`: seconds between two messages of one person (0, 30, 60, 300, 900); `reports`: from one person in an hour (0: no limit, 1, 3, 10); `pinned`: the id of a message of the common chat, or `null` |
| `PATCH /api/cases/:id/pins` `{ ids, status }` | The same as for one report, for up to 200 |
| `POST /api/cases/:id/pins/merge` `{ ids, into }` | Similar reports become one: `into` stays, the others (`ids` may hold `into` too) belong to it and follow its status. `into: null` separates them. 409 for `sos` and `found`, here and in the line above |

What is new in `GET /api/cases/:id`, each also an event with the complete new value:

- `rules: { team, slow, reports, pinned }`; `pinned`: `null` or `{ id, author, text, photo, lat, lng, t }`, also when the message is older than the last 300.
- `mutes: [{ user_id, name, chat, pins }]`: until when, 0 or a time in the past: not muted. The team gets everybody, others only themselves. Nothing is sent when the time is over: compare it with the clock.
- `pins`: `same` is how many others were merged into it. The team also gets `user_id` and `same_as`, the id of the report it was merged into: leave those out of the list, the map and the counts, and show them inside the other one. Everybody else gets only the one that stayed, and their own.

Whoever may not write gets 403 with a text to show. Do not keep such a message and send it again. Hide the field for writing while `rules.team` or my own `chat` in `mutes` says so. What was written without signal (`late` of at least a minute) is not held back by `slow`.

## Private messages, read times, notification centre

The whole team is on one side, one helper on the other. Nobody else ever sees it, and it is deleted when the search ends.

- `GET /api/cases/:id`: `direct: [{ id, with, name, avatar, mine, team, author, text, t }]`, oldest first. `with`: the conversation, which is the helper; `team`: written by the team. The team gets all of them, a helper their own. `can.direct`: I may write to the team, because I offered help, was asked, or was written to; it does not depend on `can.chat`. For the team, `with` is also on every offer and every `needs[].people` entry.
- `POST /api/cases/:id/direct` `{ with?, text, once, late }` → `{ id }`; a helper needs no `with`. `DELETE …/direct/:id`: my own, the team any. Events `direct` (one message) and `undirect` `{ id }`.
- Its notification has `case`, `with` and the category `reply`. Android gets it as data only after `reply: true` in `POST /api/me/push`.
- `read: { chat, staff, <with>: t }` in `GET /api/cases/:id`: up to when I have read what. `POST /api/cases/:id/read` `{ with, t }`; it never goes back. Event `read` `{ with, t }` on my other devices.
- `GET /api/me/notices?lang=hu` → `{ notices: [{ id, case, case_name, topic, title, text, t, read, urgent, order?, status?, others?, about?: { kind, id }, pin? }], talks: [{ case, case_name, with, name, avatar, team, text, t, unread }], unread: { notices, messages } }`. What waits for an answer, was accepted or is urgent and unread comes first, then the newest; what the team has settled is left out, and everybody who has gone silent is one line (`about` is `{ kind: 'walk' }` without `id` then). The last 100 of the last 30 days, also without a device for notifications, following the same topics and rights. `status` of a request: `sent` (can be answered), `accepted`, `declined`, `missed`, `done` or `gone`; `about` is missing when the thing is gone. `others`: so many are going already, then accept with `also`. `unread.messages` counts private messages only.
- `POST /api/me/notices/read` `{ until }`. Event `notice` `{}`: something changed, fetch the list again after a random 0 to 3 seconds, because many phones get it in the same moment.

Videos: `POST /api/videos` with an MP4 or MOV, up to one minute and 40 MB → `{ photo }`, shown at the same address in parts (`Range`). The server wipes the place and everything about the device.

Pictures and videos of a report follow it: send the report with `files`: how many will come, then for each one `POST /api/cases/:cid/files` with `{ of, photo, once }`, where `of` is the `once` of the report. At most 6. In a report `photo` is its first picture and `files` are the others.

Photos: `POST /api/photos` with the raw JPEG as body → `{ photo }`, shown at `/photos/:photo`. **Before uploading, shrink to 1600 px, re-encode, and remove the metadata**, which can contain the place.

## Live updates

`GET /api/cases/:id/stream` is a server-sent event stream. Connect first, hold the events back, load the search, then apply them; otherwise something is missed. There is a `ping` every 15 seconds; after 40 seconds of silence, reconnect. After every reconnection load the search again. Respect `retry`. Close the stream in the background.

| Event | |
|---|---|
| `case settings pins resources areas grounds zones tasks offers needs team stats rules mutes` | The new value of that key, complete |
| `searchers` | Complete list |
| `moved` | `{ t, set, gone, origin, at }`: `set` are complete rows, `gone` is a list of `n`. `at` is flat, four numbers for each person: `n, dLat, dLng, meters`; position = (`origin` + d) / 100000 |
| `offer-at` | `{ id, lat, lng, t }`: where somebody available is now. Team only |
| `order-at` | The same for somebody on the way who is not available otherwise; `id` is that of the order in `needs[].people`. Team only |
| `cells` | `{ t, c }`: `c` is flat, three numbers for each square: `dx, dy, passes`, where dx and dy are the difference from the previous square, starting at 0 |
| `message`, `unmessage` | One message; `{ id }` of a deleted one |
| `alert` | `{ id, type }` of an SOS or found report: vibrate |
| `reload` | My rights changed: reconnect and load everything again |
