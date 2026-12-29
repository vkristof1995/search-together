package app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** The lists beside the map, for searchers and for those who run the search. */

val pinNames = mapOf("sighting" to "Sighting", "clue" to "Clue, object", "camera" to "Camera", "building" to "Checked building", "danger" to "Danger", "meeting" to "Meeting point", "other" to "Other", "sos" to "Needs help", "found" to "Found?")
private val pinStates = mapOf("open" to "To be checked", "verified" to "Confirmed", "rejected" to "Ruled out", "done" to "Settled")
val pinIcons = mapOf("sighting" to Icons.Default.Visibility, "clue" to Icons.Default.Search, "camera" to Icons.Default.Videocam, "building" to Icons.Default.Home, "danger" to Icons.Default.Warning, "meeting" to Icons.Default.Flag, "sos" to Icons.Default.Sos, "found" to Icons.Default.Favorite)
private val roleNames = mapOf("admin" to "Admin", "moderator" to "Moderator", "family" to "Close relative", "trusted" to "Approved volunteer", "pending" to "Asking to join", "blocked" to "Banned")

@Serializable private data class Weather(val temp: Double, val min: Double, val sunset: String)
@Serializable private data class Forecast(val weather: Weather? = null)

fun LazyListScope.details(live: Live, desk: Desk, brief: Boolean) { // brief: that part stands right above
    val c = live.info
    if (c.risk != null) item { DangerCard(live, modifier = Modifier.padding(16.dp)) }
    if (!brief && !c.notice.isNullOrEmpty()) item { Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(MaterialTheme.colorScheme.primaryContainer)) {
        Row(Modifier.padding(16.dp), Arrangement.spacedBy(16.dp)) { Icon(Icons.Default.Campaign, null); Text(c.notice!!, style = MaterialTheme.typography.titleMedium) }
    } }
    if (c.status != "active") item { Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(MaterialTheme.colorScheme.tertiaryContainer)) {
        Column(Modifier.padding(16.dp)) { Text(t(if (c.status == "found") "Found" else "This search is closed."), style = MaterialTheme.typography.titleMedium); Text(t(if (c.status == "found") "Thank you to everyone who helped." else "The organisers have ended this search. Nobody needs to go out any more. Thank you for your help.")) }
    } }
    if (live.can.join && c.status == "active") item {
        val model = LocalModel.current
        if (model.me == null) Card(Modifier.fillMaxWidth().padding(16.dp)) { Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Text(t("Join to see the searchers and reports"), style = MaterialTheme.typography.titleMedium)
            Text(t("Until then the map shows only the place and the searched ground. A name is enough, or stay anonymous."))
            Button({ model.asking = Model.Ask.JOIN }) { Text(t("Join")) }
        } }
    }
    if (c.vague && c.status == "active") item { Item({ Text(t("Some details are protected")) }, supportingContent = { Text(t("For the safety of {name}, only approved volunteers see the exact place and the live map. You can still send a report.", "name" to c.name)) }, leadingContent = { Icon(Icons.Default.Lock, null) }) }
    if (c.listed == false) item { Item({ Text(t("Only reachable by link")) }, supportingContent = { Text(t("It appears on the public list once the site operator approves it. You can share the link in the meantime.")) }, leadingContent = { Icon(Icons.Default.Link, null) }) }
    item { Box(Modifier.fillMaxWidth().padding(8.dp), Alignment.Center) { Face(c.photo, 144.dp) } }
    val facts = listOf("Last seen" to listOf(time(c.seen_at), c.seen_place).filter { it.isNotEmpty() }.joinToString("\n"), "Clothing" to c.clothing, "Health" to c.health, "Description" to c.description, "Police case number" to c.police_ref)
    items(facts.drop(if (brief) 2 else 0).filter { it.second.isNotEmpty() }) { (label, value) -> Item({ Text(value) }, overlineContent = { Text(t(label)) }) }
    if (c.tell.isNotEmpty() && c.status == "active") item { Item({ TellList(c.tell) }, overlineContent = { Text(t("What to look out for")) }) }
    if (c.traits.isNotEmpty()) item { val model = LocalModel.current; Item({ Tags(c.traits.map { model.traitName(it) }) }, overlineContent = { Text(t("What one has to know about them")) }, trailingContent = { Icon(Icons.Default.Lock, null, Modifier.size(20.dp)) }) }
    items(c.facts) { f -> val go = starter(); val model = LocalModel.current
        Item({ Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { if (f.value.isNotEmpty()) SelectionContainer { Text(f.value) }; if (f.photo != null) Box(Modifier.clickable(onClickLabel = t("Large photo")) { go(web(model.server.url("/photos/${f.photo}"))) }) { Photo(f.photo) } } },
            overlineContent = { Text(f.label) }, trailingContent = if (f.staff) { { Icon(Icons.Default.Lock, t("Only the team sees it"), Modifier.size(20.dp)) } } else null)
    }
    item("weather") {
        val model = LocalModel.current
        val w by produceState<Weather?>(null, c.id) { value = try { model.read<Forecast>("/api/cases/${c.id}/weather", 6).weather } catch (_: ApiError) { null } }
        w?.let { Item({ Text(t("{temp}°, {min}° at night · dark from {sunset}", "temp" to Math.round(it.temp), "min" to Math.round(it.min), "sunset" to it.sunset)) }, overlineContent = { Text(t("Weather on site")) }) }
    }
    item { Emergency(Modifier.padding(16.dp)) }
    items(live.resources, { it.id }) { r ->
        val model = LocalModel.current; val go = starter(); var asking by remember { mutableStateOf(false) }
        val link = r.value.startsWith("https://") || r.value.startsWith("http://")
        Item({ Text(if (r.kind == "phone" || link) r.title else r.value) }, if (r.kind == "phone") Modifier.clickable { go(dial(r.value)) } else if (link) Modifier.clickable { go(web(r.value)) } else Modifier,
            overlineContent = if (r.kind == "phone" || link) null else { { Text(r.title) } }, supportingContent = if (r.kind == "phone") { { Text(r.value) } } else null,
            leadingContent = { Icon(if (r.kind == "phone") Icons.Default.Call else if (link) Icons.Default.Link else Icons.Default.Info, null) },
            trailingContent = { if (live.staff) IconButton({ asking = true }) { Icon(Icons.Default.Delete, t("Delete")) } })
        if (asking) Confirm(t("Delete"), r.title, t("Delete"), true, { asking = false }) { model.launch { act("DELETE", "resources/${r.id}") } }
    }
    if (c.status == "active") item {
        val model = LocalModel.current; val mine = live.offers.firstOrNull { it.mine }
        if (live.staff || mine != null || !live.can.ground) Go(t(if (mine == null) "Offer other help" else "Your offer of help"), Icons.Default.VolunteerActivism) { desk.open("offer") }
        if (mine != null) Box(Modifier.padding(horizontal = 16.dp)) { val hear = switcher {}; Toggle(t("The team may send me where I am needed"), mine.ready, t(AVAILABLE)) { on -> model.launch { if (available(on, c.id) && on && canPush && !pushOn) hear() } } }
        if (mine != null) Go(t("Withdraw my offer"), Icons.Default.Close, danger = true) { model.launch { act("DELETE", "offers/${mine.id}") } }
    }
    item {
        val model = LocalModel.current; val go = starter()
        if (c.name.isNotEmpty()) Go(t("Share"), Icons.Default.Share) { go(shared(t("Help find {name}", "name" to c.name) + " " + model.server.url("/s/${c.id}"))) }
        if (c.name.isNotEmpty()) Go(t("Poster"), Icons.Default.Print) { go(web(model.server.url("/poster/${c.id}"))) }
    }
    if (!live.staff && live.pins.isNotEmpty()) reports(live, desk, true)
    item {
        var open by remember { mutableStateOf(false) }
        Item({ Text(t("How to search safely")) }, Modifier.clickable { open = !open }, leadingContent = { Icon(Icons.Default.HealthAndSafety, null) }, trailingContent = { Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null) })
        if (open) for (tip in listOf("Don’t go alone, and tell someone where you are heading.", "Take a charged phone, a torch, water and a high-visibility vest.", "Look into thickets, ditches, sheds and under cars. Stop now and then, call their name, and listen.",
            "If you find an object, don’t touch it. Photograph it, report it, and call 112.", "Only enter private land with permission.", "If you find them: call 112, stay with them, keep them warm. Don’t post photos of them."))
            Text(t(tip), Modifier.padding(horizontal = 24.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

/** A long list shows its beginning first, so that what comes after it stays within reach. */
fun <T> LazyListScope.few(desk: Desk, name: String, all: List<T>, first: Int, id: (T) -> String, row: @Composable LazyItemScope.(T) -> Unit) {
    val short = name !in desk.whole && all.size > first + 2
    items(if (short) all.take(first) else all, { name + id(it) }) { row(it) }
    if (short) item("whole $name") { TextButton({ desk.whole += name }, Modifier.padding(horizontal = 4.dp).heightIn(min = 48.dp)) { Text(t("Show all {n}", "n" to all.size)) } }
}

/** What waits for a decision comes first. */
fun LazyListScope.reports(live: Live, desk: Desk, title: Boolean = false) {
    if (title) item { Heading(t("Reports")) }
    if (live.pins.isEmpty()) item { Text(t("No reports yet"), Modifier.padding(16.dp)) }
    val several = live.pins.filter { !it.hidden && it.type != "sos" && it.type != "found" }; val picked = desk.picked
    if (live.staff && picked != null) {
        item("picked") { Picked(several.filter { it.id in picked }, desk) }
        return items(several, { it.id }) { p -> val on = p.id in picked
            Row(Modifier.toggleable(on, role = Role.Checkbox) { desk.picked = if (on) picked - p.id else picked + p.id }.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) { Icon(if (on) Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked, null, tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant); PinLine(p) }
        }
    }
    if (live.staff && several.size > 1) item("pick") { TextButton({ desk.picked = emptySet() }, Modifier.padding(horizontal = 4.dp).heightIn(min = 48.dp)) { Icon(Icons.Default.Checklist, null); Spacer(Modifier.width(8.dp)); Text(t("Select several")) } }
    val (open, rest) = live.pins.partition { it.status == "open" }; val waiting = open.sortedByDescending { it.type == "sos" || it.type == "found" }
    if (live.staff && waiting.isNotEmpty()) item { Heading(t("To be checked") + " · " + waiting.size) }
    @Composable fun row(p: Pin) = PinLine(p, Modifier.clickable { desk.show(p); desk.sheet(false) })
    few(desk, "waiting", waiting, if (title) 5 else 10, { it.id }) { row(it) }
    if (live.staff && waiting.isNotEmpty() && rest.isNotEmpty()) item { HorizontalDivider(Modifier.padding(vertical = 8.dp)) }
    few(desk, "checked", rest, if (title) 5 else 10, { it.id }) { row(it) }
}

@Composable fun PinLine(p: Pin, modifier: Modifier = Modifier) = Item({ Text(p.text?.ifEmpty { null } ?: t(pinNames[p.type] ?: "Other"), maxLines = 2, overflow = TextOverflow.Ellipsis) }, modifier,
    supportingContent = { Text(listOfNotNull(time(p.t), pinStates[p.status]?.let { t(it) }, if (p.same > 0) t("{n} similar", "n" to p.same) else null).joinToString(" · ")) },
    leadingContent = { Icon(pinIcons[p.type] ?: Icons.Default.Info, t(pinNames[p.type] ?: "Other"), tint = if (p.type == "sos" && p.status in listOf("open", "verified")) MaterialTheme.colorScheme.error else LocalContentColor.current) },
    trailingContent = { if (p.photo != null) Icon(Icons.Default.Image, t("Photo")) })
/** What can be done with several reports at once. */
@OptIn(ExperimentalLayoutApi::class)
@Composable private fun Picked(all: List<Pin>, desk: Desk) = Column(Modifier.padding(horizontal = 16.dp)) {
    val model = LocalModel.current; var merging by remember { mutableStateOf(false) }
    fun set(status: String) = model.launch { if (act("PATCH", "pins") { put("ids", ids(all.map { it.id })); put("status", status) }) desk.picked = null }
    Row(verticalAlignment = Alignment.CenterVertically) { Text(t("{n} selected", "n" to all.size), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium); TextButton({ desk.picked = null }) { Text(t("Cancel")) } }
    if (all.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button({ set("verified") }) { Text(t("Confirm")) }
        OutlinedButton({ set("rejected") }) { Text(t("Rule out")) }
        if (all.size > 1) FilledTonalButton({ merging = true }) { Text(t("Merge")) }
    }
    if (merging) MergeForm(all, { merging = false }) { desk.picked = null }
}

/** One report with everything that can be decided about it. The decision comes before the picture. */
@Composable fun PinDetail(live: Live, p: Pin, desk: Desk) {
    val model = LocalModel.current; val go = starter(); var asking by remember { mutableStateOf<String?>(null) }; val lat = p.lat; val lng = p.lng
    fun set(status: String) = model.launch { change("pins", p.id, status) }
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) { IconButton({ desk.pin = null }, Modifier.padding(horizontal = 4.dp)) { Icon(Icons.AutoMirrored.Filled.ArrowBack, t("Back")) }; Text(t(pinNames[p.type] ?: "Other"), style = MaterialTheme.typography.titleLarge) }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            if (!p.text.isNullOrEmpty()) Text(p.text!!, style = MaterialTheme.typography.bodyLarge)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Hint(time(p.t) + (p.author?.let { " · " + who(it) } ?: "") + (pinStates[p.status]?.let { " · " + t(it) } ?: "") + p.lat?.let { a -> p.lng?.let { b -> model.away(a, b) } }.orEmpty(), Modifier.weight(1f))
                val user = p.user_id // whoever sends too much can be dealt with from here
                if (live.staff && !p.mine && user != null) { val m = live.team.firstOrNull { it.user_id == user }; RoleMenu(live, user, m?.role, m?.account == 1, desk, p.author) }
            }
            states[p.state]?.let { Text(t("How are they?") + " " + t(it), style = MaterialTheme.typography.titleMedium) }
            if (p.quiet) Hint(t("Only the organisers and the sender know about this."))
            p.phone?.takeIf { it.isNotBlank() }?.let { n -> Button({ go(dial(n)) }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Icon(Icons.Default.Call, null); Spacer(Modifier.width(8.dp)); Text(t("Call") + " · " + n) } }
            if (live.staff) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (p.status != "verified" && p.type != "sos") Button({ set("verified") }, Modifier.weight(1f).heightIn(min = 48.dp)) { Icon(Icons.Default.Check, null); Spacer(Modifier.width(8.dp)); Text(t("Confirm")) }
                    if (p.status != "rejected") OutlinedButton({ set("rejected") }, Modifier.weight(1f).heightIn(min = 48.dp)) { Icon(Icons.Default.Close, null); Spacer(Modifier.width(8.dp)); Text(t("Rule out")) }
                }
            } else if (p.mine && p.type == "sos" && p.status != "done") Big(t("Resolved")) { set("done") }
            if (lat != null && lng != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton({ go(web("geo:$lat,$lng?q=$lat,$lng")) }, Modifier.weight(1f).heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 12.dp)) { Icon(Icons.Default.Directions, null); Spacer(Modifier.width(6.dp)); Text(t("Directions"), maxLines = 1) }
                FilledTonalButton({ desk.look(LatLng(lat, lng)) }, Modifier.weight(1f).heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 12.dp)) { Icon(Icons.Default.Map, null); Spacer(Modifier.width(6.dp)); Text(t("On map"), maxLines = 1) }
            }
            Enclosures(p.media, 420.dp)
        }
        if (live.staff && live.info.status == "active" && lat != null && lng != null) Go(t("New task here"), Icons.Default.PersonPinCircle) { desk.order = Sending(null, LatLng(lat, lng)) }
        if (live.staff && p.status != "done" && p.status != "rejected") Go(t(if (p.type == "sos") "Resolved" else "Settled"), Icons.Default.CheckCircle) { set("done") }
        val similar = live.merged[p.id].orEmpty()
        if (similar.isNotEmpty()) Heading(t("{n} similar", "n" to similar.size))
        for (x in similar) Column {
            PinLine(x); Box(Modifier.padding(horizontal = 16.dp)) { Enclosures(x.media) }
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Hint(x.author?.let(::who).orEmpty(), Modifier.weight(1f))
                OutlinedButton({ model.launch { act("POST", "pins/merge") { put("ids", ids(listOf(x.id))); put("into", JsonNull) } } }) { Text(t("Separate")) }
            }
        }
        if (live.staff && p.quiet && p.state in listOf(null, "alive")) Go(t("Tell everyone"), Icons.Default.Campaign) { asking = "tell" }
        if (live.staff && lat != null && lng != null && p.type != "sos" && p.type != "found" && live.zones.none { it.has(lat, lng) }) { val other = t(pinNames[p.type] ?: "Other"); Go(t("Make it a zone on the map"), Icons.Default.Draw) { model.launch { zoneFrom(p, lat, lng, other) } } }
        if (live.staff || p.mine) Go(t("Delete"), Icons.Default.Delete, danger = true) { asking = "delete" }
    }
    if (asking == "tell") Confirm(t("Tell everyone"), t("Every searcher sees that somebody was found, but not where. This can’t be undone."), t("Tell everyone"), close = { asking = null }) { model.launch { act("POST", "pins/${p.id}/tell") } }
    if (asking == "delete") Confirm(t("Delete"), t("This can’t be undone."), t("Delete"), true, { asking = null }) { model.launch { if (act("DELETE", "pins/${p.id}")) desk.pin = null } }
}

fun LazyListScope.jobs(live: Live, desk: Desk, shares: Map<String, Int>) {
    val active = live.info.status == "active"; val runs = live.staff && active
    val calls = if (active) live.pins.filter { it.type == "sos" && it.status in listOf("open", "verified") } else emptyList()
    val needs = if (active) live.needs.filter { it.status != "done" }.sortedWith(compareBy<Need> { if (it.status == "open") 0 else 1 }.thenByDescending { it.changed_t }) else emptyList()
    if (calls.isNotEmpty() || needs.isNotEmpty()) {
        items(calls, { "call" + it.id }) { p -> val red = MaterialTheme.colorScheme.error
            Item({ Text(t("{who} needs help", "who" to (p.author?.let(::who) ?: t("A searcher"))), color = red, style = MaterialTheme.typography.titleMedium) }, Modifier.clickable { desk.show(p); desk.sheet(false) },
                supportingContent = { Text(listOf(p.text.orEmpty(), time(p.t)).filter { it.isNotEmpty() }.joinToString(" · ")) }, leadingContent = { Icon(pinIcons["sos"] ?: Icons.Default.Info, null, tint = red) })
        }
        few(desk, "wanted", needs, 8, { it.id }) { Wanted(live, it, desk) }
    }
    if (live.areas.isEmpty() && live.tasks.isEmpty() && !runs && calls.isEmpty() && needs.isEmpty()) item { Item({ Text(t("No tasks")) }, supportingContent = { Text(t("When the team posts one, you can take it on here.")) }) }
    // Mine, then what nobody has taken yet.
    val (areas, searched) = live.areas.sortedBy { if (it.mine) 0 else if (it.status == "open") 1 else 2 }.partition { it.status != "done" }
    val (tasks, ready) = live.tasks.sortedBy { if (it.mine) 0 else if (it.status == "open") 1 else 2 }.partition { it.status != "done" }
    few(desk, "areas", areas, 8, { it.id }) { JobRow(live, "areas", it, shares[it.id] ?: 0, desk) }
    few(desk, "tasks", tasks, 8, { it.id }) { JobRow(live, "tasks", it, null, desk) }
    if (runs) item("new") { Hint(t("To add one, hold your finger on the map where it is."), Modifier.padding(16.dp, 12.dp)) }
    val met = if (live.staff) live.needs.filter { it.status == "done" } else emptyList(); val done = searched.size + ready.size + met.size
    if (done > 0) {
        val open = "done" in desk.whole
        item("done") { Item({ Text(t("Done") + " · " + done) }, Modifier.clickable(role = Role.Button) { if (open) desk.whole -= "done" else desk.whole += "done" }, trailingContent = { Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null) }) }
        if (open) {
            few(desk, "met", met, 8, { it.id }) { NeedRow(live, it, desk) }
            few(desk, "searched", searched, 8, { it.id }) { JobRow(live, "areas", it, shares[it.id] ?: 0, desk) }
            few(desk, "ready", ready, 8, { it.id }) { JobRow(live, "tasks", it, null, desk) }
        }
    }
    if (live.zones.isNotEmpty()) {
        item { Heading(t("Marked on the map")) }
        few(desk, "zones", live.zones, 8, { it.id }) { z -> val look = lookOf(z.kind)
            Item({ Text(z.name) }, Modifier.clickable { desk.look(z.polygon); desk.zone = z.id }, supportingContent = { Text(t(look.label)) }, leadingContent = { Icon(look.icon, null, tint = androidx.compose.ui.res.colorResource(look.color)) })
        }
    }
    val shown = if (live.staff) live.grounds.sortedByDescending { it.status == "open" } else emptyList()
    if (shown.isNotEmpty() || (live.can.ground && active)) {
        item { Heading(t("Searched without the app")) }
        if (active) item { Go(t("Mark it on the map"), Icons.Default.Draw) { desk.draw(true) } }
        few(desk, "grounds", shown, 5, { it.id }) { g ->
            val model = LocalModel.current; var asking by remember { mutableStateOf(false) }
            Item({ Text(g.note.orEmpty()) }, Modifier.clickable { desk.look(g.polygon) }, supportingContent = { Text(t("{n} people", "n" to g.people) + " · " + time(g.t ?: 0.0)) }, trailingContent = {
                Row { if (g.status == "open") FilledTonalButton({ model.launch { act("PATCH", "grounds/${g.id}") } }) { Text(t("Confirm")) }; IconButton({ asking = true }) { Icon(Icons.Default.Delete, t("Delete")) } }
            })
            if (asking) Confirm(t("Delete"), g.note, t("Delete"), true, { asking = false }) { model.launch { act("DELETE", "grounds/${g.id}") } }
        }
    }
    if (live.staff && active) {
        item { Heading(t("Wrongly shown as searched")) }
        item { Go(t("Choose a walk"), Icons.Default.Timeline) { desk.walker = null; desk.open("walks") } }
        item { Go(t("Mark an area"), Icons.Default.HighlightAlt, t("For example when somebody only drove through.")) { desk.draw(false, clear = true) } }
    }
}
/** Something the team needs at a place. Whoever can may take it on, asked or not. */
@Composable private fun Wanted(live: Live, n: Need, desk: Desk) {
    val model = LocalModel.current; var taking by remember { mutableStateOf(false) }; val mine = n.mine?.status == "accepted"; val going = n.going ?: 0
    val go = t(if (going > 0) "I’m going too" else "I’m going")
    val others = when {
        live.staff -> doing(n, live); mine -> t("On your way")
        n.count > 1 -> t("{count} people needed, {n} going so far", "count" to n.count, "n" to going)
        going > 0 -> t("{n} going already", "n" to going); else -> ""
    }
    val line = listOf(if (n.kind.isEmpty()) "" else t(n.kind), model.position?.let { km(Geo.distance(it.lat, it.lng, n.lat, n.lng)) }.orEmpty(), others).filter { it.isNotEmpty() }.joinToString(" · ")
    Item({ Text(n.text) }, Modifier.clickable { if (live.staff) desk.need = n.id else desk.look(LatLng(n.lat, n.lng)) },
        leadingContent = { Icon(iconOf(n.kind), null, tint = androidx.compose.ui.res.colorResource(if (n.status == "open") R.color.asked else R.color.blue)) },
        supportingContent = { Column { if (line.isNotEmpty()) Text(line); if (n.going != null && live.job?.mine?.status != "accepted") /* one at a time */ FilledTonalButton({ if (model.joined) taking = true else model.asking = Model.Ask.JOIN }) { Text(go) } } })
    if (taking) Confirm(n.text, t("If you go, the team sees where you are until you are done."), go, close = { taking = false }) { model.launch { act("POST", "needs/${n.id}/take") } }
}
/** An area tapped on the map: what it is, how it stands, and the step that comes next. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun AreaCard(live: Live, desk: Desk, shares: Map<String, Int>) {
    val j = live.areas.firstOrNull { it.id == desk.area }; val close = { desk.area = null }
    if (j == null) return SideEffect(close)
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(bottom = 16.dp)) {
            JobRow(live, "areas", j, shares[j.id] ?: 0, desk) { close(); desk.open("start") }
            Text(t(when { j.status == "done" -> "This part has been searched."; j.mine -> "Walk through it. The app draws where you have been."
                j.status == "taken" -> "Somebody took it already. Choose another part, so that more ground is covered."; else -> "The team marked this part to be searched. Take it, so that others go elsewhere." }),
                Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
@Composable fun JobRow(live: Live, kind: String, j: Job, share: Int?, desk: Desk, start: (() -> Unit)? = null) {
    val model = LocalModel.current; var asking by remember { mutableStateOf(false) }; var partly by remember { mutableStateOf(false) }; var marking by remember { mutableStateOf(false) }
    fun set(status: String) { model.launch { change(kind, j.id, status) }; if (status == "done" && share != null && share < 60) partly = true }
    if (partly) Confirm(t("Was the rest searched too?"), t("Phones recorded only {n}% of this area. If others searched it without the app, mark it as searched.", "n" to (share ?: 0)), t("Yes, mark it"), close = { partly = false }) { marking = true }
    if (marking) GroundForm(live, j.polygon.orEmpty(), {}) { marking = false }
    val state = when { j.status == "done" -> t("Done"); j.status != "taken" -> ""; j.mine -> t("You took it"); else -> j.who?.let(::who) ?: t("Taken") }
    val away = j.polygon?.takeIf { it.isNotEmpty() }?.let { p -> model.position?.let { t("{km} away", "km" to km(Geo.distance(it.lat, it.lng, p.sumOf { c -> c[0] } / p.size, p.sumOf { c -> c[1] } / p.size))) } }.orEmpty()
    val line = listOf(share?.let { t("{n}% covered", "n" to it) }.orEmpty(), state, away).filter { it.isNotEmpty() }.joinToString(" · ")
    Item({ Text(j.name ?: j.text.orEmpty()) }, if (j.polygon != null) Modifier.clickable { desk.area = null; desk.look(j.polygon!!) } else Modifier,
        leadingContent = { if (share != null) CircularProgressIndicator({ share / 100f }, Modifier.size(28.dp)) else Icon(if (j.status == "done") Icons.Default.CheckCircle else Icons.Default.TaskAlt, null) },
        supportingContent = {
            Column {
                if (line.isNotEmpty()) Text(line)
                if (live.info.status == "active") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (j.status == "open") FilledTonalButton({ if (model.joined) set("taken") else model.asking = Model.Ask.JOIN }) { Text(t("I’ll take it")) }
                    else if (j.mine || live.staff) {
                        val first = start?.takeIf { j.mine && j.status == "taken" && model.walk == null && live.can.ground } // one step stands out: the next one
                        if (first != null) Button(first) { Text(t("Search")) }
                        if (j.status == "taken") { if (first == null) Button({ set("done") }) { Text(t("Done")) } else FilledTonalButton({ set("done") }) { Text(t("Done")) } }
                        OutlinedButton({ set("open") }) { Text(t("Give back")) } }
                }
            }
        },
        trailingContent = { if (live.staff && j.status != "taken") IconButton({ asking = true }) { Icon(Icons.Default.Delete, t("Delete")) } })
    if (asking) Confirm(t("Delete"), j.name ?: j.text, t("Delete"), true, { asking = false }) { model.launch { act("DELETE", "$kind/${j.id}") } }
}

fun Model.role(id: String, role: String?) = launch { act("POST", "roles") { put("user_id", id); put("role", role) } }

/** Everybody around the search: who asks to join, who is out there, who offered something, and who runs it. */
/** `whole`: no filter is on. */
fun LazyListScope.people(live: Live, desk: Desk, whole: Boolean = true) {
    val (asking, team) = live.team.filter { says(desk.query, who(it.name)) }.partition { it.role == "pending" }
    val out = live.searchers.filter { desk.query.isBlank() || says(desk.query, it.name.orEmpty()) }.sortedWith(compareByDescending<Searcher> { it.live }.thenByDescending { it.t })
    if (live.team.size + live.offers.size + live.searchers.size > 8) item("query") { Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { Field(desk.query, { desk.query = it }, t("Name, or what they offer")) } }
    if (asking.isNotEmpty()) {
        item { Heading(t("Asking to join") + " · " + asking.size) }
        few(desk, "asking", asking, 3, { it.user_id }) { m ->
            val model = LocalModel.current
            Item({ Text(who(m.name)) }, supportingContent = m.phone?.let { { Text(it) } }, leadingContent = { Face(m.avatar, 40.dp) },
                trailingContent = { Row { Button({ model.role(m.user_id, "trusted") }) { Text(t("Let in")) }; IconButton({ model.role(m.user_id, null) }) { Icon(Icons.Default.Close, t("Refuse")) } } })
        }
    }
    resources(live, desk)
    item { Heading(t("On the ground") + " · " + if (whole) live.stats.live else live.searchers.count { it.live }) }
    if (live.searchers.isEmpty()) item { Text(t("Nobody is searching right now"), Modifier.padding(16.dp)) }
    few(desk, "out", out, 5, { it.id }) { s ->
        val member = live.team.firstOrNull { it.user_id == s.user_id }; val battery = s.battery
        val model = LocalModel.current
        Item({ Text(s.name?.let(::who) ?: t("Volunteer")) }, Modifier.clickable { model.opened = s.found.key; desk.look(LatLng(s.lat, s.lng)) },
            supportingContent = {
                Column {
                    Text(if (s.live) listOf(if (s.people > 1) t("{n} people", "n" to s.people) else "", km(s.meters)).filter { it.isNotEmpty() }.joinToString(" · ") else t("no signal, {when}", "when" to time(s.t)))
                    if (battery != null && battery <= 20) Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Default.BatteryAlert, null, Modifier.size(16.dp), MaterialTheme.colorScheme.error); Text("$battery%", color = MaterialTheme.colorScheme.error) }
                }
            },
            leadingContent = { Icon(if (s.live) Icons.AutoMirrored.Filled.DirectionsWalk else Icons.Default.WifiOff, null, Modifier.size(22.dp), androidx.compose.ui.res.colorResource(if (s.live) R.color.live else R.color.gone)) },
            trailingContent = { Row { Call(s.phone); s.user_id?.let { RoleMenu(live, it, member?.role, member?.account == 1, desk) } } })
    }
    item { Heading(t("Team")) }
    few(desk, "team", team, 5, { it.user_id }) { m ->
        Item({ Text(who(m.name)) }, supportingContent = { Text(t(roleNames[m.role] ?: "Volunteer")) }, leadingContent = { Face(m.avatar, 40.dp) }, trailingContent = { Row { Call(m.phone); RoleMenu(live, m.user_id, m.role, m.account == 1, desk) } })
    }
    item { Go(t("Invite"), Icons.Default.PersonAdd) { desk.open("invite") } }
}

@Serializable private data class Walked(val id: String, val user_id: String? = null, val name: String? = null, val mode: String? = null, val started: Double, val meters: Double, val track: Boolean = false, val counts: Boolean)
/** What somebody walked, or everybody: the team decides what counts as searched. */
@Composable fun Walks(live: Live, user: String?, close: () -> Unit) {
    val model = LocalModel.current; var all by remember { mutableStateOf<List<Walked>?>(null) }; val id = live.info.id
    suspend fun load() { model.attempt { all = model.read<List<Walked>>("/api/cases/$id/walks").filter { user == null || it.user_id == user } } }
    LaunchedEffect(id, user) { load() }
    Page(t("Walks"), close) { padding ->
        val list = all
        if (list == null) Box(Modifier.fillMaxSize().padding(padding), Alignment.Center) { CircularProgressIndicator() }
        else LazyColumn(contentPadding = padding) {
            item { Hint(t(if (list.isEmpty()) "Nobody has walked here yet." else "A walk that does not count disappears from the searched ground. Its route is kept, so you can take this back."), Modifier.padding(16.dp)) }
            items(list, { it.id }) { w ->
                Item({ Text(if (w.track) t("Recorded track") else who(w.name.orEmpty())) },
                    supportingContent = { Text(listOf(time(w.started), Mode.entries.firstOrNull { it.name == w.mode }?.let { t(it.label) }.orEmpty(), km(w.meters), if (w.counts) "" else t("does not count")).filter { it.isNotEmpty() }.joinToString(" · ")) },
                    trailingContent = { val act: () -> Unit = { model.launch { if (act("PATCH", "walks/${w.id}") { put("counts", !w.counts) }) load() } }
                        if (w.counts) FilledTonalButton(act) { Text(t("Don’t count")) } else OutlinedButton(act) { Text(t("Count again")) } })
            }
        }
    }
}

/** Gives somebody who is already here another role in this search. Moderators also make moderators; admins and relatives belong to the admins. */
@Composable private fun RoleMenu(live: Live, id: String, current: String?, account: Boolean, desk: Desk, name: String? = null) {
    val model = LocalModel.current; val admin = live.role == "admin"; val team = current == "admin" || current == "moderator"
    var open by remember { mutableStateOf(false) }; var banning by remember { mutableStateOf(false) }
    var muting by remember { mutableStateOf(false) }; var deleting by remember { mutableStateOf(false) }
    val called = name ?: live.team.firstOrNull { it.user_id == id }?.name ?: live.searchers.firstOrNull { it.user_id == id }?.name.orEmpty()
    if (!admin && (current == "admin" || current == "family")) return
    Box {
        IconButton({ open = true }) { Icon(Icons.Default.MoreVert, t("Change role")) }
        DropdownMenu(open, { open = false }) {
            @Composable fun line(label: String, role: String?, enabled: Boolean = true) = DropdownMenuItem({ Text(t(label)) }, { open = false; if (role == "blocked") banning = true else model.role(id, role) }, enabled = enabled)
            if (admin && current != "admin") line("Make admin", "admin", account)
            if (current != "moderator") line("Make moderator", "moderator", account)
            if (admin && current != "family") line("Mark as close relative", "family")
            if (!account) Hint(t("They can only join the team once they have registered."), Modifier.padding(horizontal = 12.dp).widthIn(max = 240.dp))
            if (current != "trusted" && !team) line("Approve as volunteer", "trusted")
            if (current != null) line(if (current == "blocked") "Lift the ban" else "Make regular volunteer", null)
            if (live.info.status == "active") DropdownMenuItem({ Text(t("Walks")) }, { open = false; desk.walker = id; desk.open("walks") })
            if (!team) {
                DropdownMenuItem({ Text(t(if (live.muted(id, { it.chat }) != null || live.muted(id, { it.pins }) != null) "Muted, change" else "Mute")) }, { open = false; muting = true })
                DropdownMenuItem({ Text(t("Delete all they wrote")) }, { open = false; deleting = true })
            }
            if (current != "blocked") line("Ban from this search", "blocked")
        }
    }
    if (muting) MuteForm(live, id, called) { muting = false }
    if (deleting) DeletePosts(id, called) { deleting = false }
    if (banning) Confirm(t("Ban from this search"), listOfNotNull((live.team.firstOrNull { it.user_id == id }?.name ?: live.searchers.firstOrNull { it.user_id == id }?.name)?.let(::who), if (current == "trusted") t("A ban also ends the invitation link of the approved volunteers. Make a new one for the others.") else null).joinToString("\n").ifEmpty { null }, t("Ban from this search"), true, { banning = false }) { model.role(id, "blocked") }
}

@Serializable private data class Pending(val id: String, val role: String, val name: String, val expires: Double)
@Serializable private data class Made(val code: String? = null)
private val hints = mapOf("volunteer" to "Anyone can use it, as often as needed.", "trusted" to "Sees protected details too. A whole group can use it for 7 days, so only send it to people you trust.",
    "family" to "Always sees the exact place and the health details, also after the search is closed. For one person, within 7 days.",
    "moderator" to "Edits details and checks reports. For one person, within 7 days.", "admin" to "Manages everything, including the team. For one person, within 7 days.")

/** Access by link, for people with or without an account. The server ties the role to the link. */
@Composable fun Invite(live: Live, close: () -> Unit) {
    val model = LocalModel.current; val go = starter(); val id = live.info.id
    var role by remember { mutableStateOf("volunteer") }; var open by remember { mutableStateOf(emptyList<Pending>()) }
    var links by remember { mutableStateOf(mapOf("volunteer" to model.server.url("/s/$id"))) } // the address of the search: nothing is created for it
    suspend fun load() { try { open = model.get("/api/cases/$id/invites") } catch (_: ApiError) {} }
    LaunchedEffect(Unit) { load() }
    var mailing by remember { mutableStateOf(false) }
    if (mailing) Prompt(t("E-mail"), t("E-mail"), "", t("Send"), close = { mailing = false }) { to -> val r = role; model.launch { if (act("POST", "invites") { put("role", r); put("email", to) }) { toast = t("Invitation sent"); load() } } }
    Page(t("Invite"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(bottom = 16.dp)) {
            for (r in if (live.role == "admin") listOf("volunteer", "trusted", "family", "moderator", "admin") else listOf("volunteer", "trusted", "moderator"))
                Item({ Text(t(roleNames[r] ?: "Volunteer")) }, Modifier.clickable { role = r }, supportingContent = { Text(t(hints[r]!!)) }, leadingContent = { RadioButton(r == role, { role = r }) })
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            val url = links[role]
            if (url == null) Box(Modifier.padding(16.dp)) { Big(t("Create a link")) { val wanted = role; model.launch { attempt { decode<Made>(server.post("/api/cases/$id/invites") { put("role", wanted) }).code?.let { links = links + (wanted to server.url("/join/$it")) } }; load() } } }
            else {
                QR(url)
                Go(t("Share"), Icons.Default.Share) { go(shared(t("Help find {name}", "name" to live.info.name) + " " + url)) }
                CopyLink(url)
            }
            if (model.mail) Go(t("E-mail"), Icons.Default.Email) { mailing = true }
            if (open.isNotEmpty()) Heading(t("Open invitations"))
            for (l in open) Item({ Text(t(roleNames[l.role] ?: "Volunteer")) }, supportingContent = { Text(who(l.name) + " · " + t("until {when}", "when" to time(l.expires))) },
                trailingContent = { OutlinedButton({ model.launch { if (act("DELETE", "invites/${l.id}")) { links = links.filterKeys { it == "volunteer" }; load() } } }) { Text(t("Withdraw")) } })
        }
    }
}

/** " · 1.2 km away", when the phone knows where it is. */
fun Model.away(lat: Double, lng: Double) = position?.let { " · " + t("{km} away", "km" to km(Geo.distance(it.lat, it.lng, lat, lng))) }.orEmpty()
