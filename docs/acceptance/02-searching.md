# WALK: recording a walk

| ID | When | Then | Where |
|---|---|---|---|
| WALK-01 | "Start searching", on foot, alone | Recording starts within seconds of the first good GPS point; distance and time run; their own position is on the map | both |
| WALK-02 | Before the phone asks for location | It has been said why the location is needed | app |
| WALK-03 | Location is refused | Says what is missing and how to turn it on; ground is not shown as covered | both |
| WALK-04 | Only the approximate location is allowed | Says that covered ground can't be recorded this way | app |
| WALK-05 | Ten minutes of walking at walking pace | A strip along the way is coloured, about 16 m wide; the team sees the same strip within seconds | both |
| WALK-06 | Somebody drives with "On foot" on | The ground they drive through is not coloured | both |
| WALK-07 | GPS is bad (accuracy worse than 40 m) | Nothing is coloured, and it says that the signal is weak | both |
| WALK-08 | Standing still for ten minutes | The same squares do not count as searched again and again | both |
| WALK-09 | A second person walks the same way | The ground shows that it was searched twice | both |
| WALK-10 | "We are a group of 12" | The team sees 12 people at that place; the number of searchers grows by 12 | both |
| WALK-11 | The screen is turned off and the phone goes in a pocket | The walk goes on, without a gap; a notification shows that it is on | app |
| WALK-12 | The page is hidden for more than a minute | On coming back it says for how long nothing was recorded | web |
| WALK-13 | The walk is finished | Thanks, with the distance; the person is off the map; the ground stays | both |
| WALK-14 | A walk is started while another one runs on another phone of the same person | Only the newer one goes on; the older phone says so | both |
| WALK-15 | GPS is lost under trees for five minutes, then comes back 300 m away | The straight line between the two places is not coloured | both |
| WALK-16 | Location is switched off in the phone's settings during a walk | Says so at once, and goes on when it is back on | app |
| WALK-17 | The location permission is taken away during a walk | The walk so far is kept, and the app says what happened | app |
| WALK-18 | "With a dog", "By bike", "By car" | Each has its own width and speed limit, as in `public/geo.js` | both |
| WALK-19 | The person taps the notification of the walk | The search they are walking for opens | app |
