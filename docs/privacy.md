# Privacy and safety

A missing person may be hiding from someone, or a crime may be involved. Whoever harmed them can open the page too. So every search has its own settings (gear icon → *Who sees what*), changed by its admins.

## Who sees what

Levels: everyone · joined volunteers · **approved** volunteers · the team.

| | Open | Balanced (default) | Protected |
|---|---|---|---|
| Exact place last seen | everyone | everyone | approved |
| Health | everyone | team | team |
| Where searchers are | everyone | joined | team |
| Searched ground, tasks | everyone | everyone | approved |
| Reports | everyone | joined | approved |
| Chat | joined | joined | approved |
| Team checks reports first | no | yes | yes |
| Hide everything once closed | yes | yes | yes |

Each line can be changed on its own. The operator can choose the preset for new searches with `PRIVACY=open|balanced|protected`.

- **Anyone can join, even anonymously.** "Joined" is therefore not protection. Only "approved" and "team" keep a determined stranger out.
- Whatever would reveal the place (searchers, covered ground, reports, chat) is never more visible than the place itself. Others see a rounded area of about 5 km.
- Name, photo, clothing and description are always public while the search is active: that is the poster.
- The rules are applied on the server. Hidden data never reaches the browser.

## Always

- "I found them": others only learn that a report came in. The place goes to the team and the sender only.
- Phone numbers are visible to the team only. Offers of help are deleted when the search ends.
- Anonymous helpers show up as a number, for the team as well. Their position is still on the map while they search.
- When a search closes, GPS tracks are deleted. Only the coverage grid stays, which does not say who went where.
- Photos are shrunk on the phone, which removes the GPS position hidden in them.
- Unlisted searches are only reachable by link and ask search engines not to index them.
- Every change made by the team is logged.

## What it cannot do

- Names are not verified, and an approved volunteer can still leak what they see.
- Once a link or picture is on Facebook, it stays there after the search is closed.
- The operator of the site can read everything.
- There is no automatic deletion of closed searches yet. The operator can delete them by hand, which removes all data and photos.

Whoever runs a public site is the data controller under the GDPR and needs a privacy notice, a contact for deletion requests, and a legal basis for publishing health data.

## Accounts

- Passwords are stored only as salted scrypt hashes; sign-in links and sessions only as hashes.
- An e-mail address is visible to its owner only, never to the team or other volunteers.
- "Forgotten password" answers the same whether or not the address is registered.
- A new password signs out all other devices. People can see and sign out their devices themselves.
- "Delete my profile" removes the name, picture, e-mail, phone number, offers and GPS tracks. Reports and messages stay under a number.
