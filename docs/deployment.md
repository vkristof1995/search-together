# Deployment

One Node process, one `data/` folder. Settings are environment variables; they can go into a `.env` file read by `node --env-file=.env server.mjs`.

| Variable | Default | |
|---|---|---|
| `PORT` | `8470` | |
| `DATA_DIR` | `./data` | database, photos, operator key |
| `HTTPS_URL` | – | https address of the site, offered to visitors who arrive over http. It may have a path, see below |
| `SMTP_URL` | – | mail server, `smtps://user:password@host`; needs `MAIL_FROM` and `HTTPS_URL` too |
| `MAIL_FROM` | – | sender address of the e-mails |
| `LAN_HTTPS_PORT` | `PORT` + 2 | local https for testing, see below |
| `OPERATOR` | – | your name and postal address, shown in the terms and the privacy notice; required by law on a public site |
| `OPERATOR_EMAIL` | – | address for complaints and data requests; until both are set, the site calls itself a test site |
| `HOSTING` | – | name, address and e-mail of the hosting company |
| `SITE_LANG` | `en` | language of link previews (`en`, `hu`) |
| `APNS_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` | – | notifications to iPhones, see below |
| `FCM_KEY_FILE`, `FCM_PROJECT_ID`, `FCM_APP_ID`, `FCM_API_KEY`, `FCM_SENDER_ID` | – | notifications to Android phones, see below |
| `PRIVACY` | `balanced` | preset for searches that were not changed: `open`, `balanced`, `protected` |

**Sharing a host with something else:** `HTTPS_URL` may have a path, such as `https://example.org/search`. The proxy has to take the path off and pass the `Host` header on; `tailscale serve --set-path=/search` and Caddy's `handle_path` do both. The home page is then `https://example.org/search/`, with the slash.

The app trusts `X-Forwarded-For` and `X-Forwarded-Proto` only from the same machine, so run the https proxy there. Of several addresses in `X-Forwarded-For` it takes the last one, which is what the proxy itself saw; the others can be made up by the visitor.

Without a mail server everything works except address confirmation and "Forgotten password"; e-mail invitations then open in the inviter's own mail app. The operator can give somebody a new password with `node tools/reset-password.mjs`.

## Notifications

**Browsers** work at once, on an https address. The server makes its own key, `data/vapid.json`; keep it in the backup, because a new key ends all subscriptions. On an iPhone the page has to be on the home screen first.

**iPhone app:** make a key for the Apple Push Notifications service at developer.apple.com (Certificates, Identifiers & Profiles → Keys). `APNS_KEY_FILE` is the downloaded `.p8` file, `APNS_TOPIC` the bundle id of the app.

**Android app:** make a Firebase project with an Android app in it. `FCM_KEY_FILE` is the JSON key of a service account that may send messages; the other four are in the project settings. They are not secret: the app gets them from the server, so nothing has to be built into it.

Without these keys the apps say that this server cannot send them notifications. Everything else works.

## GPS on phones in your own network

Phones refuse to share their location with plain http addresses. For testing without a domain:

1. `node tools/lan-cert.mjs <IP address of this computer>` (needs `openssl`), then restart the server.
2. On each phone, open `http://<IP address>:8470/phone` once and follow the steps. iPhones install a profile, Android phones a certificate.
3. Use `https://<IP address>:8472`.

The key that signed the certificate is destroyed right away, so the profile cannot vouch for any other site. Remove it from the phone when testing is over. Volunteers should never be asked to do this: a real search needs a public https address.

## Private network (Tailscale)

```
tailscale serve --bg --https=8471 http://127.0.0.1:8470
```

Gives an https address that only your own devices can open. Good for testing GPS on phones. Facebook previews do not work this way.

On Windows, `start-hidden.vbs` starts the server without a window.

## Small server or AWS

A Lightsail or EC2 instance with 1 GB of memory should do for a start; see the measurement below.

Measured with simulated phones on a 4-core Intel N150 mini PC, all in one search, everybody sending GPS and watching the map:

| Searching at once | CPU (of one core) | Download per person | 95% of uploads answered in | Memory |
|---|---|---|---|---|
| 200 | 8% | 0.8 KB/s | 18 ms | 65 MB |
| 1000 | 19% | 2.9 KB/s | 106 ms | 68 MB |

With 2000 the server used about a third of a core, but uploads became slow or were refused. The simulated phones ran on the same machine, so this says little about a real server. The program uses one core.

1. Install Node 22, copy the project, run `node server.mjs` as a systemd service with its own user.
2. Put Caddy in front: `example.org { reverse_proxy 127.0.0.1:8470 }` gets a certificate by itself.
3. Open ports 80 and 443 only. 8470 stays closed.
4. The server puts a copy of the database into `data/backups` every day and keeps seven. That helps against mistakes, not against losing the disk, so also back up `data/` elsewhere: `sqlite3 data/db.sqlite ".backup backup.sqlite"` plus the `photos` folder, encrypted, to S3.

SQLite and the live stream need a single process with a persistent disk, so Lambda and several parallel instances do not fit. If one server is ever too small, the database and the stream have to be moved out first.
