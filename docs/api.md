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
| `GET /api/config` | `terms` (version to accept), `httpsUrl`, `mail`, `operator`, `push` (what this server can send to: `web` is the public VAPID key, `ios` is true, `android` holds the Firebase options the app starts with), `found` (people found so far: approved searches closed as found, without samples, also after their deletion) |
| `GET /api/me` | Profile; `id: null` when not joined. `terms: false` means they have to be accepted |
| `POST /api/me` | Join or edit: `{ name \| anon: true, phone?, avatar?, terms }`. Always send every field: what is missing is cleared |
| `POST /api/me/terms` | `{ terms }` |
| `POST /api/me/push` | Sign this device up for notifications: `{ kind: "ios", address: <token>, sandbox, lang }`, `{ kind: "android", address: <token>, lang }`, or `{ kind: "web", address, p256dh, auth, lang }` from the subscription of the browser. Send it again when the address or the person changes |
| `DELETE /api/me/push` | Sign this device out |
| `GET /api/me/push` | Whether this device is signed up, and `nearby` |
| `POST /api/me/nearby` | `{ lat, lng, km: 10\|25\|50\|100 }` to hear of new searches near a place, `{ km: null }` to stop |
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
| `GET /api/cases/:id/cells` | Covered ground: `[[x, y, passes, t], …]` |
| `GET /api/cases/:id/searchers` | People on the ground |
| `GET /api/cases/:id/weather` | |
| `POST /api/cases/:id/join` | Ask to be approved, in a protected search |
| `GET /api/cases/:id/stream` | Live updates, see below |

`GET /api/cases/:id` returns `case`, `role` (`admin`, `moderator`, `family`, `trusted`, `pending`, `blocked` or `null`), `can` (what this person may see: `details`, `place`, `health`, `people`, `ground`, `reports`, `chat`), `pins`, `areas`, `tasks`, `grounds`, `offers`, `resources`, `messages`, `team`, `stats`, `settings`, and `mine`: ids of my running walks. **Build the screen from `can`, never from guesses**: the server has already removed what must not be seen. With `case.vague` the place is only a rounded area; never draw it as an exact point. A closed search may have an empty name.

A person who opened the link of one search (`/s/:id`) sees that search only, without a way to the list. This is on purpose: people must not mix up the searches.

## Recording a walk

1. `POST /api/cases/:id/sessions` `{ mode: foot|dog|bike|car, people, once, late }` → `{ id }`. It ends any other walk of the same person.
2. `POST /api/sessions/:sid/points` `{ now, battery, points: [{ lat, lng, acc, t }] }` → `{ meters, every }`. At most 500 points at once, oldest first. `now` is the phone's clock when sending; the server corrects a wrong clock with it. `battery` is a whole number or `null`. Wait at least `every` milliseconds before the next upload; it grows with the crowd.
3. `POST /api/sessions/:sid/stop`

Keep a point after 5 seconds or 8 meters. Points already received are ignored, so resend after a lost answer. Write every point to disk before anything else, and upload whole walks in the order they were made, even if a walk was finished without signal.

What counts as searched is in `public/geo.js`. Clients repeat it to colour the strip at once, also offline. `test/vectors/geo.json` holds cases with the expected result; every client has a test that runs them.

## Everything else that can be sent

| `POST /api/cases/:id/…` | |
|---|---|
| `pins` | `{ type, lat, lng, text?, photo?, staff?, tell?, once, late }`; type: `sighting clue danger camera building meeting other sos found` |
| `offers` | `{ text, phone, lat, lng, ready?, late }`; one per person, a new one replaces it. `ready`: the team may send them, see below |
| `messages` | `{ text?, photo?, lat?, lng?, staff?, once, late }` |
| `grounds` | `{ polygon, people, note, late }` |

`PATCH …/areas/:id` or `…/tasks/:id` with `{ status: "taken" | "done" | "open" }` takes, finishes or gives back a job. `PATCH …/pins/:id` `{ status: "done" }` settles my own SOS. `DELETE` works on my own pins, offers, messages and grounds.

`found` goes to the organisers only, unless `tell: true`. Do not notify other volunteers in any other way: nobody should learn bad news from an alert.

## Sending helpers

Like a courier service, but everybody is a volunteer: whoever is available gets a request, and accepts it or not. Nobody has to take part in this to search.

An offer carries `ready`, `at_t` (when their phone last told where they are, or `null`) and `order`: `null` or `{ id, text, lat, lng, area_id, status, t, changed_t }`. `status`: `sent` → `accepted` → `done`, or `declined`. There is one order for each person; a new one replaces it. The team sees all offers, everybody else only their own.

| | |
|---|---|
| `POST /api/cases/:id/available` `{ on }` | I am available, or not any more. Off also takes back what I had accepted |
| `POST /api/cases/:id/here` `{ lat, lng }` | Where I am, while I am available. Answers `{ every }`: wait that many milliseconds. Only the last place is stored, so send the newest one and never a queue. 410: stop, I am not available any more. Not needed during a walk, its points do the same |
| `PATCH …/orders/:id` `{ status }` | My answer: `accepted`, `declined` (also after accepting) or `done`. 404: called off in the meantime |
| `POST …/orders` `{ offer, text, lat, lng, area? }` | Team: ask somebody. With `area` the text may be empty, and accepting takes the area |
| `DELETE …/orders/:id` | Team: call it off |

The person must see plainly that the team can see them, and be able to turn it off in one tap. The request arrives as an urgent notification of the topic `mine`.

## Notifications

`GET /api/cases/:id/follow` → `{ topics: [{ id, on }] }`, `POST` with `{ topics: [ids] }` chooses. Only the topics somebody may choose are listed; hide the ones the client does not know. The topics and the usual choice for each role are in `server/notify.mjs`.

A notification carries `url` (`/s/:id`): open that search when it is tapped. Android uses two channels, `urgent` and `news`; the app creates them.

Photos: `POST /api/photos` with the raw JPEG as body → `{ photo }`, shown at `/photos/:photo`. **Before uploading, shrink to 1600 px, re-encode, and remove the metadata**, which can contain the place.

## Live updates

`GET /api/cases/:id/stream` is a server-sent event stream. Connect first, hold the events back, load the search, then apply them; otherwise something is missed. There is a `ping` every 15 seconds; after 40 seconds of silence, reconnect. After every reconnection load the search again. Respect `retry`. Close the stream in the background.

| Event | |
|---|---|
| `case settings pins resources areas grounds tasks offers team stats` | The new value of that key, complete |
| `searchers` | Complete list |
| `moved` | `{ t, set, gone, origin, at }`: `set` are complete rows, `gone` is a list of `n`. `at` is flat, four numbers for each person: `n, dLat, dLng, meters`; position = (`origin` + d) / 100000 |
| `offer-at` | `{ id, lat, lng, t }`: where somebody available is now. Team only |
| `cells` | `{ t, c }`: `c` is flat, three numbers for each square: `dx, dy, passes`, where dx and dy are the difference from the previous square, starting at 0 |
| `message`, `unmessage` | One message; `{ id }` of a deleted one |
| `alert` | `{ id, type }` of an SOS or found report: vibrate |
| `reload` | My rights changed: reconnect and load everything again |
