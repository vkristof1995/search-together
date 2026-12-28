# OFF: weak or no signal, an empty battery, a closed app

| ID | When | Then | Where |
|---|---|---|---|
| OFF-01 | The signal is lost during a walk | Recording goes on; it says that the points are waiting on the phone | both |
| OFF-02 | The signal comes back | Everything is sent by itself, with the original times, once | both |
| OFF-03 | A walk is started and finished without any signal | It reaches the team later, as one walk | both |
| OFF-04 | The page is reloaded without signal | It opens, with the last known map and the walk still running | web |
| OFF-05 | The app is killed during a walk and opened again | The walk goes on; how long the gap was is said; the points before it are there | app |
| OFF-06 | The phone restarts during a walk | As OFF-05 | app |
| OFF-07 | A report with a photo is sent without signal | Says that it is saved and will be sent; it arrives once, with its photo and its original time | both |
| OFF-08 | **"I'm in trouble" is sent without signal** | Says plainly that nobody has got it yet, and to call 112; never looks as if help was on the way | both |
| OFF-09 | "I found them" is sent without signal | As OFF-08: says that the team does not know yet, and to call | both |
| OFF-10 | The home page is opened without signal | Says that the server can't be reached; keeps trying; no endless spinner | both |
| OFF-11 | The search is closed while somebody walks without signal | On coming back it says that the search is over; nothing is left hanging | both |
| OFF-12 | The search is deleted while somebody walks without signal | As OFF-11 | both |
| OFF-13 | The server restarts while people are searching | Everybody reconnects by themselves; no walk is lost | both |
| OFF-14 | The person signs out while something is still waiting to be sent | Warned, or it is still sent; never silently lost, never sent in somebody else's name | both |
| OFF-15 | A call for help waits on the phone, and its sender was signed out from another device | Says that nobody has got it, and offers to sign in; putting it away asks first | both |
| OFF-16 | An hour is walked without signal, and meanwhile the same person starts on a tablet | The hour still counts once the phone has signal | both |
| OFF-17 | A photo of a find crawls on a weak signal, and help is needed | The call for help goes at once, not after the photo | both |
| OFF-18 | The app is started without signal by somebody who is not recording a walk | 112, "I found them" and "Help" are there; what is typed stays when the signal returns | app |
