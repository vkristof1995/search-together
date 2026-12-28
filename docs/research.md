# Research (December 2026)

**GPS in the browser**
- Works only in the foreground with the screen on; there is no background location for web pages on iOS or Android.
- Screen Wake Lock works in Safari; in home-screen web apps since iOS 18.4 ([WebKit 254545](https://bugs.webkit.org/show_bug.cgi?id=254545)).
- Geolocation requires https.

**Facebook**
- The Groups API was removed in April 2024 ([summary](https://smashballoon.com/doc/facebook-api-changes-affecting-groups-april-2024/)). What still works: linking to the group, and rich link previews built from Open Graph tags.
- Facebook builds a preview by visiting the page, so the site has to be reachable from the public internet.

**Maps**
- OpenStreetMap's tile servers [forbid](https://operations.osmfoundation.org/policies/tiles/) downloading areas in advance.
- [OpenFreeMap](https://openfreemap.org) has no request limit or key, and can be self-hosted. We save a 5 km area around the search on the phone when a search starts.

**Existing tools**
- Professional teams use tools such as [CalTopo](https://caltopo.com/rescue): powerful, but made for trained teams, although guests have been able to join by a QR code [since 2020](https://blog.caltopo.com/?p=2263).
- [Samen Zoeken](https://samenzoeken.app) (Netherlands and Belgium, since 2023) is the nearest: free, for relatives and volunteers, shows where people have walked. It has to be installed. [FindSquad](https://www.findsquad.app) (US, 2025) is similar, joined by a code.
- Not found: one that opens from a plain link without installing anything, has a control room, is open source, or is in Hungarian. That is the gap: untrained volunteers arriving through a Facebook post.

**Who helps in Europe**
- The European hotline for missing children is [116 000](https://missingchildreneurope.eu/hotline-116-000/).
- Rescue dog and search teams are usually called out by the police. The app has to support their coordinator, not compete with them; hence areas, GPX export and team-only information.
