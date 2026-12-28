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

Announcements, links and notes of the team go to those who may see the exact place, because they can give it away. Public phone numbers are always shown.

Each line can be changed on its own. The operator can choose the preset for new searches with `PRIVACY=open|balanced|protected`.

- **Close relatives** see what approved volunteers see, and always the exact place and the health details, also after the search is closed. Only admins can give this role. Relatives do not see phone numbers or what is meant for the team, and news of somebody found reaches them through the team, not the app.
- **Anyone can join, even anonymously.** "Joined" is therefore not protection. Only "approved" and "team" keep a determined stranger out.
- Whatever would reveal the place (searchers, covered ground, reports, chat) is never more visible than the place itself. Others see a rounded area of about 5 km.
- Name, photo, clothing and description are always public while the search is active: that is the poster.
- Other details (a licence plate, a car, anything with a name of its own) are never shown to strangers, and are not on the page of the link, the poster or the shared picture. Those who joined and may see the exact place get them, unless the team keeps one to itself. **Anyone can join, so mark as team-only what must not get around.**
- The rules are applied on the server. Hidden data never reaches the browser.

## Always

- "I found them": by default only the team and the sender know, so the family is not told by a phone alert. The sender can choose to tell everyone, or the team can do it later. Others then learn that somebody was found, never where.
- What the team needs somewhere, with its place, is in the list of tasks of everybody who joined and may see the exact place. They see how many are going, not who.
- Phone numbers are visible to the team only. Offers of help are deleted when the search ends.
- Anonymous helpers show up as a number, for the team as well. Their position is still on the map while they search.
- When a search closes, GPS tracks are deleted. Only the coverage grid stays, which does not say who went where.
- Photos are shrunk on the phone, which removes the GPS position hidden in them.
- Unlisted searches are only reachable by link and ask search engines not to index them.
- Every change made by the team is logged.
- Notifications follow the same rights as the screens: nobody is told about something they could not open. The server never puts phone numbers, health details or places in them, but announcements and chat messages are sent as they were written, with whatever people typed. The text passes through Apple, Google or the maker of the browser; browsers get it encrypted.

## What it cannot do

- Names are not verified, and an approved volunteer can still leak what they see.
- Once a link or picture is on Facebook, it stays there after the search is closed.
- The operator of the site can read everything.
- A closed search is deleted one year after closing. Admins can delete it earlier with all data and photos, but only after saving a backup.
- A deleted search disappears for everyone at once, but for 30 days the site operator can still restore it, because an admin could be involved in the disappearance. After that, or when the operator deletes it for good, its data and photos are removed. During the 30 days a photo still opens for somebody who kept its exact address.
- The server also keeps a daily copy of the database (without photos) for 7 days, so anything deleted stays in those copies for up to a week longer. This applies to deleted profiles too.

## Found, alive or not

- Whether somebody was found alive is asked in the report and when the search is closed. Only the team and the sender of the report can read it. Notifications to the team only say that there is a report.
- If they did not survive, everybody else, relatives in the app too, gets exactly what they get when no reason is given: the same page, the same notification. The search is not counted as a success. The team has to confirm that the family has been told in person.
- If they are alive, those who helped see what they did together. Names appear only for people who helped with their name and only to those who could see the searchers during the search; anonymous helpers are only in the sums. These numbers are kept until the search is deleted, without the tracks.

## Backup as evidence

- Closing a search first saves everything into one ZIP file: a readable report, the raw data, the GPS tracks and the photos. Saving and closing are one step, so nothing can be lost in between.
- Moderators can close a search too, but not without this file. An admin can choose not to save it.
- Only admins of the search can download it. Anonymous helpers stay anonymous in it, and e-mail addresses are left out. It does contain names, phone numbers and who went where, so keep it safe.
- The backup stays on the server until the search is deleted. For that, the admin has to show the downloaded file, which proves that it is complete.
- The server keeps the fingerprint (SHA-256) of the file even after the deletion. `sha256sum` of a copy must match the `archives` table; if it does, the copy is unchanged. The fingerprint shows that nobody altered the file after it was saved, not that the reports in it are true.
- Risk to know about: an admin could be involved in the disappearance. That is why deletion can be undone by the operator for 30 days, see above.

## Terms and privacy notice

- `/terms` and `/privacy` are built in, in English and Hungarian (`public/js/legal.js`). Nobody can send anything before accepting them; the server enforces it and stores which version was accepted and when. When `TERMS` in `server/app.mjs` changes, everybody is asked again.
- **Crash reports and usage data** go to Google only from the phone apps, only if the operator built them with a Firebase project, and only after the person said yes to each. The notice describes both. How long usage data is kept is set in the operator's Google account: look it up, and write it into the notice before switching it on.
- Whoever runs a public site is the data controller under the GDPR. Set `OPERATOR`, `OPERATOR_EMAIL` and `HOSTING`, see [deployment](deployment.md).
- The texts were written with care but not by a lawyer. Have them checked before a public launch, above all the legal basis for publishing the photo and health data of a missing person.

## Accounts

- Passwords are stored only as salted scrypt hashes; sign-in links and sessions only as hashes.
- An e-mail address is visible to its owner only, never to the team or other volunteers.
- "Forgotten password" answers the same whether or not the address is registered.
- A new password signs out all other devices. People can see and sign out their devices themselves.
- "Download my data" gives people everything stored about them in one file.
- The apps keep a copy of what was opened, so that it is there without signal: searches with chat, reports and health details as far as this person may see them, the list, notices and photos. It stays out of backups of the phone. It is deleted when somebody signs out or another profile is used, when a search is gone, and after 30 days; the copy of a search that has closed since is deleted as soon as the app hears of it.
- "Delete my profile" removes the name, picture, e-mail, phone number, offers and GPS tracks. Reports and messages stay under a number.
