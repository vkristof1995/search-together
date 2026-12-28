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

## Second look (28 December 2026), for the backlog

From search results and summaries, not from reading each study in full. Check the source before a number goes into the app.

- **Where people are found.** The standard work is Robert Koester's *Lost Person Behavior*: distances by the kind of person, in quarters ([contents](https://www.dbs-sar.com/LPB/Table%20of%20Contents.pdf), also a [DHS app](https://www.dhs.gov/science-and-technology/lost-person-behavior-app)). For dementia an older, small study gives 0.88 km on average, 2.56 km for other older people, and 46% deaths when it took longer than 24 hours. Advice from the [University of Florida](https://archive.news.ufl.edu/articles/2003/12/uf-researcher-more-intensive-search-patterns-may-prevent-deaths-of-lost-alzhei.html): first the inhabited area, after 12 hours the natural and hidden places within a mile. See also this [review](https://link.springer.com/doi/10.1186/1471-2318-11-28).
- **How well ground was searched** depends on effort, size of the area and how hard the person is to see, not on whether somebody was there ([US Coast Guard guide](https://www.dco.uscg.mil/Portals/9/CG-5R/nsarc/LSA%20-%20Simple%20Design%20Volume%20I%2005-20-06.pdf)). Our 12 m on each side is a simple version of it.
- **Professional tools** have assignments, clues, shifts and resources ([CalTopo](https://blog.caltopo.com/?p=741)) and ready-made plans for the first steps ([D4H](https://www.d4h.com/blog/d4h-incident-management-for-search-rescue)).
- **Volunteers who come by themselves** need a defined task and a structure early on, and must know what to do with a trace ([US guidance](https://bja.ojp.gov/sites/g/files/xyckuh186/files/Publications/VIPS_MissingPersons.pdf), [Mountain Rescue Association](https://mra.org/?p=24250)).
- **Hungary.** Experts asked by [444](https://444.hu/2026/01/23/a-kozossegimedia-feluletek-hasznalata-moralis-kerdeseket-vet-fel-de-az-elsodleges-az-eletmentes): do not destroy traces, call the police before posting, ask the hospitals every 4 to 6 hours, cameras are often the quickest way in a town. The Hungarian Red Cross has shown an app for coordinating searchers; worth a talk.
- **Calling people nearby.** GoodSAM asks the three nearest and goes on to the next within 20 seconds ([app](https://apps.apple.com/app/id815154202)); PulsePoint may break through Do Not Disturb with a special permission from Apple ([Wikipedia](https://en.wikipedia.org/wiki/PulsePoint)).
- **Under stress.** A [first aid app](https://scitepress.org/Papers/2013/44411/pdf/index.html) was tested with 74 people who were put under stress on purpose. A test at a desk does not show how people use an app in an emergency.
- **iOS** ends a Live Activity after 8 hours ([Apple](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)).
- **Not found:** studies on too many notifications among volunteers, and useful reviews of Samen Zoeken.

## Third look (28 December 2026)

Again from search results and summaries. Check the source before building on a number.

- **How urgent, and what first.** Urgency forms and first steps: [New Zealand](https://nzsar.cwp.govt.nz/assets/Downloadable-Files/Land-Search-and-Rescue-Response-Guideline-OCT-2020.pdf), its [first response](https://nzsar.cwp.govt.nz/assets/Downloadable-Files/The-Initial-Response.pdf) (points that attract people, points where they decide, lines they follow), [Vermont](https://dps.vermont.gov/sites/psd/files/documents/lost_person.pdf).
- **Calls to volunteers.** One [study of overdose alerts](https://mhealth.jmir.org/2023/1/e41551/PDF) with 112 volunteers and 993 alerts; the literature it names has 17 to 47% answering and 32% who did not get the message. Medical alerts, not searches. Direct proof that too many calls wear people out was not found, only a patent text that says so.
- **Claimed work.** [Crisis Cleanup](https://crisiscleanup.zendesk.com/hc/en-us/articles/227036588-Claiming-and-Downloading-Policy) limits how long something may be claimed and looks for doubles when saving. By its own words it is not made for volunteers who come by themselves.
- **The internet.** Police and charities warn of rumours, fraud and self-made detectives, and advise against putting the family's number in public ([Victoria Police](https://police.vic.gov.au/missing-persons-and-social-media), [City of London Police](https://www.cityoflondon.police.uk/advice/advice-and-information/missing-person/missing-persons/what-you-can-do-to-help-find-a-missing-person/missing-person-posters-publicity/), [Missing People](https://www.missingpeople.org.uk/?p=3541)).
- **After it is over.** Appeals should be deleted when somebody is found; there is a right to it ([Missing People](https://www.missingpeople.org.uk/get-help/help-services/publicity/removing-publicity), [Garda](https://www.garda.ie/en/missing-persons/support-services-missing-persons/support%20services%20missing%20persons.html)).
- **What it does to the helpers.** A talk right after and another one later, and help from outside after a missing person search ([Scottish Mountain Rescue](https://scottishmountainrescue.org/wp-content/uploads/2024/09/TOOLKIT_guide-F.pdf), [New Zealand](https://www.wildernessmag.co.nz/the-trauma-of-rescue/)).
- **Outside.** Advice for gloves goes from 56 to 60 points, with 72 for the main button, and against swiping ([one](https://app-fabric.pages.dev/blog/2024-03-field-workforce-ux), [two](https://thisisglance.com/learning-centre/how-should-i-design-apps-for-construction-workers)). From blogs, not studies: try it with real gloves.
- **Without a network.** Meshtastic is being tried by [cave rescuers](https://caverescue.eu/wp-content/uploads/2026/03/ECRA-Communications-Meshtastic-1.00.pdf), and [CalTopo users](https://help.caltopo.com/hc/en-us/community/posts/17040484104731-LoRa-Tracking-real-time) ask for it. No numbers found from real searches.
