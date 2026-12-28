# Acceptance scenarios

What people do and what they must see, in plain words, one file per topic. They say what the app does, not how: a scenario stays true while the code under it changes, and fails only when something changes for the people using it. Errors and odd cases count as much as the usual path; whatever could cost a life or give away a hiding place counts most.

| File | IDs | What |
|---|---|---|
| [01-find-and-join](01-find-and-join.md) | JOIN | Opening a link, choosing a search, joining |
| [02-searching](02-searching.md) | WALK | Recording a walk, what counts as searched |
| [03-no-signal](03-no-signal.md) | OFF | Weak or no signal, an empty battery, a closed app |
| [04-reports-and-help](04-reports-and-help.md) | REP | Reports, calls for help, "I found them", offers, chat |
| [05-control-room](05-control-room.md) | CTRL | Starting and running a search, areas, tasks |
| [06-who-sees-what](06-who-sees-what.md) | PRIV | Privacy settings, roles, bans |
| [07-accounts](07-accounts.md) | ACC | Accounts, invitations, devices, leaving |
| [08-sharing-and-paper](08-sharing-and-paper.md) | SHARE | Link preview, poster, paper map, GPX |
| [09-ending](09-ending.md) | END | Closing, backup, deleting, restoring |
| [10-look-and-access](10-look-and-access.md) | LOOK | Languages, dark mode, large text, small and wide screens |
| [11-finding-somebody](11-finding-somebody.md) | FIND | Asking the nearest volunteers to go somewhere, private messages, notifications |
| [12-map](12-map.md) | MAP | What the map shows, and where |
| [runs/](runs/) | – | One record for each run: what passed, failed or could not be checked |

**Where:** `web`, `app` (Android and iOS alike), or `both`.

## Rules

- "Right" is what the documents promise: [privacy](../privacy.md), [decisions](../decisions.md), [phone apps](../native.md), the [API](../api.md) and the README, in this order. Where they are silent, the run record asks a question instead of guessing.
- The scenario is the specification. When one fails, the app gets fixed or the document does; the scenario is not bent.
- Check what people meet: words, the map, what the other side sees. Not internal values.
- Never run them against a live server. Start your own, with sample data, as in [phone apps](../native.md#development).
- `npm test` and `npm run e2e` check many of these already. The rest is played through by hand or by an agent, and recorded in `runs/`.
