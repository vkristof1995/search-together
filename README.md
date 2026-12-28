# Search Together

A web app for finding missing people together. Volunteers open a link on their phone and start walking; everyone sees on a live map who is searching and which ground has been covered. Coordinators run the search from a desktop control room. Nothing to install.

**If someone is missing, call the police (112 in the EU) first. This app supports an official search, it does not replace one.**

![Control room](docs/img/control-room.png)

<p><img src="docs/img/phone-search.png" width="260" alt="Searching on a phone"> <img src="docs/img/phone-details.png" width="260" alt="Details of the missing person"> <img src="docs/img/phone-offer.png" width="260" alt="Offering help"></p>

## What it does

**Volunteers**
- Pick who to look for; join with a name or anonymously, no registration needed
- Register to keep the profile on several devices
- Record searched ground with the phone's GPS, also without signal; it uploads later
- One phone can stand for a whole group
- Report sightings, clues, cameras, dangers with a photo and an exact place
- Offer any other help in their own words: a dog, a drone, food, posters
- Chat, tasks, "I need help" and "I found them" buttons

**Coordinators**
- See everyone on the map, search the offers ("drone") and call the right person at once
- Say what is needed and where: the nearest volunteers get a notification with the buttons "I’m going" and "I can’t", and more people are asked until enough have accepted
- Draw areas, post tasks, check reports before others see them
- Mark ground searched by people without the app, and print paper maps for them
- Share to Facebook with a generated picture, print a poster with a QR code
- Decide [who sees what](docs/privacy.md)
- Invite volunteers and team members by QR code, link, e-mail or text message
- Export GPX for rescue teams
- Add recorded tracks (GPX) from handheld GPS units, sports watches and dog collars
- Close the search with a full backup as evidence, then delete it from the server

English and Hungarian. Light and dark. Map or satellite.

## Run it

Needs Node.js 22.13 or newer. There are no runtime dependencies and no build step.

```
node server.mjs        # http://localhost:8470
npm run demo           # adds fictional sample searches (--lang en|hu, --remove)
```

The key for signing in as the site operator is in `data/admin-key.txt` (Profile → Operator key).

Phones only share their location with **https** pages, so real use needs https in front: see [deployment](docs/deployment.md). It also describes how to test GPS on phones in your own network.

## Test

```
npm install
npm test               # server behaviour
npm run e2e            # plays through a search in Chrome, saves screenshots to shots/
```

## Read more

- [Decisions](docs/decisions.md) and the [research](docs/research.md) behind them
- [Privacy and safety](docs/privacy.md)
- [Scope and roadmap](docs/roadmap.md)
- [Deployment](docs/deployment.md)
- [API](docs/api.md) and [phone apps](docs/native.md)

## License

[MIT](LICENSE): do whatever you want with it. Bundled third-party files are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
