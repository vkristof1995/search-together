# Deployment

One Node process, one `data/` folder. Settings are environment variables; they can go into a `.env` file read by `node --env-file=.env server.mjs`.

| Variable | Default | |
|---|---|---|
| `PORT` | `8470` | |
| `DATA_DIR` | `./data` | database, photos, operator key |
| `HTTPS_URL` | – | https address of the site, offered to visitors who arrive over http |
| `SITE_LANG` | `en` | language of link previews (`en`, `hu`) |
| `PRIVACY` | `balanced` | preset for searches that were not changed: `open`, `balanced`, `protected` |

The app trusts `X-Forwarded-For` and `X-Forwarded-Proto` only from the same machine, so run the https proxy there.

## Private network (Tailscale)

```
tailscale serve --bg --https=8471 http://127.0.0.1:8470
```

Gives an https address that only your own devices can open. Good for testing GPS on phones. Facebook previews do not work this way.

On Windows, `start-hidden.vbs` starts the server without a window.

## Small server or AWS

A Lightsail or EC2 instance with 1 GB of memory should do for a start; load has not been measured yet.

1. Install Node 22, copy the project, run `node server.mjs` as a systemd service with its own user.
2. Put Caddy in front: `example.org { reverse_proxy 127.0.0.1:8470 }` gets a certificate by itself.
3. Open ports 80 and 443 only. 8470 stays closed.
4. Back up `data/`: `sqlite3 data/db.sqlite ".backup backup.sqlite"` plus the `photos` folder, encrypted, to S3.

SQLite and the live stream need a single process with a persistent disk, so Lambda and several parallel instances do not fit. If one server is ever too small, the database and the stream have to be moved out first.
