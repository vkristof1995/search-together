# Decisions

Method: question every requirement, delete what is not needed, simplify what remains, and only then speed it up and automate it.

| Decision | Why |
|---|---|
| Web page first | Volunteers arrive through a shared link and have to be useful within a minute. The price: GPS only works while the page is open and the screen is on. The app keeps the screen awake, has a pocket mode, and says so when there was a gap. |
| Node + SQLite, no dependencies, no build | One process and one file to back up. Anyone can run and change it. |
| Live updates with server-sent events | One-way updates are enough, and they reconnect by themselves. |
| Covered ground is a grid of about 6.5 m squares | Shows how often a place was searched, is cheap to store, and contains no personal data. |
| The strip along a walk is narrow: 12 m to each side on foot, 18 m with a dog, 10 m by bike or car (for a day it was 8, 15 and 6 m, which was too thin to see well on the map) | Marking ground that nobody saw is the dangerous mistake; walking somewhere twice is not. The numbers are estimates, not measurements, and stand in `public/geo.js`. |
| What counts as searched | GPS accuracy of 40 m or better, walking speed, no gaps over 2 minutes. Driving through does not count as searching. |
| Two looks for covered ground | Solid orange was measured by phones. A flat dashed shape is somebody's word: ground searched by people without the app. |
| Word-of-mouth ground waits for the team | A false "already searched" can cost a life, so it counts only after a coordinator confirms it. |
| The same goes for sightings | False or malicious reports send people the wrong way. Dangers and calls for help appear at once. |
| Offers of help are free text with search | A fixed list never covers what people can bring. Examples are there to tap; search ignores accents and case. |
| Own chat plus a link to the Facebook group | Facebook shut down its Groups API in 2024, so a group can be neither embedded nor read. |
| Sharing picture is drawn in the coordinator's browser | No image library on the server. It uses public data only and is thrown away when the data changes. |
| Map answers one question at a time | Each tab shows its own markers. Everything else can be switched on in the layers menu. |
| OpenFreeMap vector tiles with our own style | Free, can be self-hosted, and footpaths can be emphasised. OpenStreetMap's own tiles may not be downloaded for offline use. |
| Volunteers join without an account | Every extra step loses volunteers. The price: names are not verified, see [privacy](privacy.md). |
| Starting a search or being on its team needs an account | These people see phone numbers and hidden places, so they must be able to sign in again, change their password and sign out a lost phone. Registering keeps the profile somebody already helps with. |
| Text message invitations go out from the inviter's own phone | No gateway, no cost, and people trust a message from a number they know. On a computer a QR code hands the finished message to the phone. |
| Team invitations work once, for 7 days | A forwarded link must not let in a second person. Links for approved volunteers can be shared by a group. |
| Only movement is sent, once prepared for everyone | Sending the full list to everybody grew with the square of the number of people and froze at 200. The bigger the crowd, the less often phones upload and get updates, at most every 20 seconds. |
| One process on one core | Enough for 1000 people at once. Several processes would have to agree on bans and deletions, and a mistake there could show somebody what they must not see. |
| A shared link shows only that search | People could mix up the searches and report in the wrong place. The list is on the main address. |
| English source, Hungarian dictionary | The English text is the key. A new language is one file. |
| Notifications go straight to Apple, Google and the browsers | No service in between that would see who searches for whom. Browsers need no account at all; the apps need keys, which stay on the server, so anyone can build the apps without them. |
| Relatives are not told about a find by a notification | They can follow everything, but this news should come from a person. They can switch it on. |
| Volunteers hear only what concerns them | Announcements, their own reports, and dangers or tasks close to them while they are out. Too many notifications get switched off, and then the important one is missed. |
| Two native apps next to the web page | Only an app can record with the screen off. Swift and Kotlin separately, because background location is where shared frameworks are weakest. See [phone apps](native.md). |
| Operators are invited by a link that works once, for a day | They see everything, so the link must not live long, and it needs an account. The key on the server always works, so nobody can lock out its owner. |
