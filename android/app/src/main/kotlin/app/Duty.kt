package app

import android.Manifest
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsRun
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.automirrored.filled.Message
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import core.*
import java.text.NumberFormat
import java.text.Normalizer
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** Finding somebody for what the team needs, like a courier service of volunteers: the nearest are asked, and accept or not. */

/** The kinds of help, as in `public/help.js`. */
val kinds = listOf("Dog" to Icons.Default.Pets, "Drone" to Icons.Default.Air, "Search by boat" to Icons.Default.Sailing, "Plane, helicopter" to Icons.Default.Flight, "Off-road vehicle" to Icons.Default.LocalShipping, "Transport" to Icons.Default.DirectionsCar,
    "Accommodation" to Icons.Default.Hotel, "Camera footage" to Icons.Default.Videocam, "First aid" to Icons.Default.MedicalServices, "Food" to Icons.Default.Restaurant, "Posters" to Icons.Default.Print, "Phone calls" to Icons.Default.Call, "On foot" to Icons.AutoMirrored.Filled.DirectionsWalk)
fun iconOf(kind: String) = kinds.firstOrNull { it.first == kind }?.second ?: Icons.Default.LocationOn

const val AVAILABLE = "You get a request each time, and you decide. Until you turn it off, the team sees roughly where you are, and exactly only while you are on the way. You can still search on your own."

/** The same sign on the map and in the lists: free, asked, on the way, or somebody who may only be called. */
fun iconOf(job: Help.Job?) = when (job) { Help.Job.FREE -> Icons.Default.Person; Help.Job.ASKED -> Icons.Default.HourglassTop; Help.Job.MOVING -> Icons.AutoMirrored.Filled.DirectionsRun; null -> Icons.Default.Call }
@Composable fun shade(job: Help.Job?) = colorResource(when (job) { Help.Job.FREE -> R.color.green; Help.Job.ASKED -> R.color.asked; Help.Job.MOVING -> R.color.blue; null -> R.color.gone })

/** What somebody available is doing, in words. */
fun doing(o: Help): String {
    val at = o.at_t; val g = o.order
    val seen = if (at != null && System.currentTimeMillis() - at > 5 * 60_000) " · " + t("last seen {when}", "when" to time(at)) else ""
    return when (g?.status) {
        null -> t("available")
        "sent" -> t("asked {when}: {place}", "when" to time(g.t), "place" to g.text)
        "accepted" -> t("on the way, {km} left: {place}", "km" to km(Geo.distance(o.lat, o.lng, g.lat, g.lng)), "place" to g.text)
        "declined" -> t("can’t go: {place}", "place" to g.text)
        "missed" -> t("no answer: {place}", "place" to g.text)
        else -> t("done: {place}", "place" to g.text)
    } + seen
}

/** How far the search for somebody has got. */
fun doing(n: Need, live: Live): String {
    val asked = n.people("sent"); val going = n.people("accepted"); val did = n.people("done"); val name = who((going.firstOrNull() ?: did.firstOrNull())?.name.orEmpty())
    val left = kotlin.math.ceil(((asked.firstOrNull()?.until ?: 0.0) - System.currentTimeMillis()) / 60_000).toInt().coerceAtLeast(1)
    return when {
        n.status == "done" -> if (going.isEmpty() && did.isEmpty()) t("done") else t("done, {name}", "name" to name)
        n.status == "open" && n.count > 1 -> t("{n} of {count} found", "n" to going.size + did.size, "count" to n.count) + " · " + if (asked.isEmpty()) t("still looking") else t("{n} asked", "n" to asked.size)
        going.size > 1 -> t("{n} people are on the way", "n" to going.size)
        going.size == 1 -> if (going[0].checking) t("{name} was asked: still on it?", "name" to name)
            else live.place(going[0])?.let { (lat, lng) -> t("{name} is on the way, {km} left", "name" to name, "km" to km(Geo.distance(lat, lng, n.lat, n.lng))) } ?: t("{name} is on the way", "name" to name)
        asked.isEmpty() -> t("nobody yet, still looking")
        asked.size > 1 -> t("asked {n} people, {min} min left", "n" to asked.size, "min" to left)
        else -> t("asked {name}, {min} min left", "name" to who(asked[0].name), "min" to left)
    }
}

/** For the helper, always in sight: that the team sees them, how to stop it, and where they are needed. */
@Composable fun DutyCard(live: Live, desk: Desk) {
    val model = LocalModel.current; val go = starter(); val n = live.job; val mine = n?.mine
    var giving by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    if (n == null || mine == null) { if (live.duty != null) Available(live.info.id, t("You are available")); return }
    val asked = mine.status == "sent"; val c = MaterialTheme.colorScheme
    val here = model.position?.let { it.lat to it.lng } ?: live.duty?.let { it.lat to it.lng }
    fun answer(status: String) { busy = true; if (status == "declined" || status == "done") model.ended = mine.id; model.launch { if (act("PATCH", "orders/${mine.id}") { put("status", status) } && status == "done") toast = t("Thank you!"); busy = false } }
    // Who else goes. Several may, but nobody should set out without knowing it.
    val company = when {
        !asked -> if (mine.others > 0) t("{n} more on the way", "n" to mine.others) else null
        n.full -> t(if (n.count > 1) "Enough people are going already. You can go too, if you like." else "Somebody is going already. You can go too, if you like.")
        n.count > 1 -> t("{count} people needed, {n} going so far", "count" to n.count, "n" to mine.others)
        else -> null
    }
    Card(Modifier.fillMaxWidth(), RoundedCornerShape(24.dp), CardDefaults.cardColors(if (asked || mine.checking) c.tertiaryContainer else c.primaryContainer)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(t(if (asked) "The team needs you" else if (mine.checking) "Are you still on it?" else "On your way") + (here?.let { " · " + km(Geo.distance(it.first, it.second, n.lat, n.lng)) } ?: ""), Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
                    TextButton({ desk.look(LatLng(n.lat, n.lng)) }) { Text(t("On map")) }
                }
                if (n.kind.isNotEmpty()) Row(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(iconOf(n.kind), null, Modifier.size(20.dp)); Text(t(n.kind), style = MaterialTheme.typography.titleSmall) }
                Text(n.text, style = MaterialTheme.typography.titleLarge)
                if (company != null) Text(company, style = MaterialTheme.typography.bodyMedium)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val big = Modifier.weight(1f).heightIn(min = 52.dp)
                if (asked) { Button({ answer(if (n.full) "also" else "accepted") }, big, !busy) { Text(t(if (n.full) "I’m going too" else "I’m going")) }; OutlinedButton({ answer("declined") }, big, !busy) { Text(t("I can’t")) } }
                else {
                    if (mine.checking) Button({ answer("accepted") }, big, !busy) { Text(t("Still on it")) } else Button({ go(web("geo:${n.lat},${n.lng}?q=${n.lat},${n.lng}")) }, big) { Text(t("Directions")) }
                    OutlinedButton({ answer("done") }, big, !busy) { Text(t("Done")) }
                }
            }
            if (asked && live.duty == null) Text(t("If you go, the team sees where you are until you are done."), style = MaterialTheme.typography.bodySmall)
            if (!asked) Row(Modifier.fillMaxWidth()) {
                if (model.walk == null && live.can.ground) TextButton({ desk.open("start") }) { Text(t("Search")) }
                Spacer(Modifier.weight(1f))
                TextButton({ giving = true }) { Text(t("I can’t go after all")) }
            }
        }
    }
    if (giving) Confirm(t("I can’t go after all"), t("The team is told, and can send somebody else."), t("I can’t"), close = { giving = false }) { answer("declined") }
}

/** On the first page: somebody said yes in a notification, and the team sees them. */
@Composable fun OnTheWay(id: String) {
    val model = LocalModel.current
    Card(Modifier.fillMaxWidth(), RoundedCornerShape(24.dp), CardDefaults.cardColors(MaterialTheme.colorScheme.primaryContainer)) {
        Row(Modifier.padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(Icons.Default.Circle, null, Modifier.size(14.dp), colorResource(R.color.blue))
            Column(Modifier.weight(1f)) { Text(t("On your way"), style = MaterialTheme.typography.titleMedium); Text(t("The team sees where you are, also with the screen off."), style = MaterialTheme.typography.bodySmall) }
            Button({ model.open(id) }) { Text(t("Show")) }
        }
    }
}

/** Says that the team can see this person, with the way to stop it in one tap. */
@Composable fun Available(id: String, title: String) {
    val model = LocalModel.current
    Card(Modifier.fillMaxWidth(), RoundedCornerShape(24.dp), CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer)) {
        Row(Modifier.padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(Icons.Default.Circle, null, Modifier.size(14.dp), colorResource(R.color.live))
            Column(Modifier.weight(1f)) { Text(title, style = MaterialTheme.typography.titleMedium); Text(t("The team sees roughly where you are, also with the screen off."), style = MaterialTheme.typography.bodySmall) }
            OutlinedButton({ model.launch { if (available(false, id)) toast = t("The team no longer sees where you are.") } }) { Text(t("Turn off")) }
        }
    }
}

/** The question for the place, right after the person has said that they are available or on the way. Whoever only waits is asked for a rough one. */
@Composable fun AskForPlace() {
    val model = LocalModel.current
    val ask = rememberLauncherForActivityResult(RequestMultiplePermissions()) { model.placeAnswered() }
    LaunchedEffect(model.askPlace) { model.askPlace?.let { exact -> ask.launch(listOfNotNull(Manifest.permission.ACCESS_FINE_LOCATION.takeIf { exact }, Manifest.permission.ACCESS_COARSE_LOCATION).toTypedArray()) } }
}

// for the team

/** One thing the team needs, in a list. */
@Composable fun NeedRow(live: Live, n: Need, desk: Desk) = Item({ Text(n.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }, Modifier.clickable { desk.need = n.id }, supportingContent = { Text(doing(n, live)) },
    leadingContent = { Icon(iconOf(n.kind), null, tint = colorResource(when (n.status) { "open" -> R.color.asked; "taken" -> R.color.blue; else -> R.color.green })) })

/** What the team needs and how that stands, then everybody who offered help, those who can be sent first. */
fun LazyListScope.resources(live: Live, desk: Desk) {
    val ready = live.offers.any { it.job != null }
    if (ready || live.needs.isNotEmpty()) item("board") {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
            for ((job, n, name) in listOf(Triple(Help.Job.ASKED, live.needs.count { it.status == "open" }, "looking for somebody"), Triple(Help.Job.MOVING, live.needs.count { it.status == "taken" }, "on the way"), Triple(Help.Job.FREE, live.offers.count { it.job == Help.Job.FREE }, "available")))
                Surface(Modifier.weight(1f).semantics(mergeDescendants = true) {}, RoundedCornerShape(16.dp), MaterialTheme.colorScheme.surfaceContainerHigh) {
                    Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) { Text("$n", color = shade(job), style = MaterialTheme.typography.headlineSmall)
                        Text(t(name), maxLines = 1, autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = MaterialTheme.typography.labelMedium.fontSize), style = MaterialTheme.typography.labelMedium) }
                }
        }
    }
    item { Heading(t("Who offered help") + " · " + live.offers.size) }
    if (ready) item { Hint(t("Drag somebody on the map to where they are needed, or onto an area."), Modifier.padding(horizontal = 16.dp)) }
    val offers = live.offers.filter { says(desk.query, who(it.name), it.text) }.sortedWith(compareBy<Help> { when { it.job == Help.Job.FREE -> 0; it.job != null -> 1; it.status == "contacted" -> 3; else -> 2 } }.thenBy { away(live, it) })
    if (offers.isEmpty()) item("nobody") { Text(t(if (live.offers.isEmpty()) "Offers appear here as people volunteer." else "Nobody matches"), Modifier.padding(16.dp)) }
    few(desk, "offers", offers, 8, { it.id }) { o ->
        Item({ Text(o.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }, Modifier.clickable { desk.help = o.id },
            supportingContent = { Text(who(o.name) + " · " + if (o.job != null) doing(o) else km(away(live, o)) + if (o.status == "contacted") " · " + t("contacted") else "") },
            leadingContent = { Icon(iconOf(o.job), null, Modifier.size(22.dp), shade(o.job)) }, trailingContent = { Call(o.phone, o.with) })
    }
}
private fun away(live: Live, o: Help) = Geo.distance(live.info.seen_lat, live.info.seen_lng, o.lat, o.lng)

/** Somebody who offered help, with everything the team can do about it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun HelpCard(live: Live, desk: Desk) {
    val model = LocalModel.current; val go = starter(); val o = live.offers.firstOrNull { it.id == desk.help }; val close = { desk.help = null }
    if (o == null) return SideEffect(close)
    val job = o.job; val g = o.order
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
                Text(who(o.name), style = MaterialTheme.typography.headlineSmall)
                Text(o.text, style = MaterialTheme.typography.bodyLarge)
                Hint(o.phone + " · " + t("{km} away", "km" to km(away(live, o))) + " · " + time(o.t))
                if (job != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(iconOf(job), null, Modifier.size(20.dp), shade(job)); Text(doing(o)) }
                if (job == Help.Job.ASKED || job == Help.Job.MOVING) g?.need_id?.let { need -> Big(t("Show the request")) { close(); desk.need = need } }
                else if (job != null && live.info.status == "active") Big(t("Send somewhere")) { close(); desk.look(LatLng(o.lat, o.lng)); desk.aiming = Aiming(o) }
                else if (job == null) Hint(t("They did not ask to be sent by the app. Call or write to them."))
            }
            Spacer(Modifier.height(8.dp))
            o.with?.takeIf { it != model.me?.id }?.let { with -> Go(t("Message in the app"), Icons.Default.Forum) { model.wish = Model.Wish.Talk(with) } }
            Go(t("Call"), Icons.Default.Call) { go(dial(o.phone)) }
            Go(t("Text message"), Icons.AutoMirrored.Filled.Message) { go(texting(o.phone)) }
            Go(t("On map"), Icons.Default.Map) { close(); desk.look(LatLng(o.lat, o.lng)) }
            Go(t(if (o.status == "open") "Mark as contacted" else "Not contacted yet"), if (o.status == "open") Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked) { model.launch { change("offers", o.id, if (o.status == "open") "contacted" else "open") } }
        }
    }
}

private val said = mapOf("sent" to "waiting for an answer", "accepted" to "on the way", "declined" to "can’t go", "missed" to "no answer", "done" to "done")
/** One thing the team needs: who was asked, what they said, and what can be done about it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun NeedCard(live: Live, desk: Desk) {
    val model = LocalModel.current; val n = live.needs.firstOrNull { it.id == desk.need }; val close = { desk.need = null }
    if (n == null) return SideEffect(close)
    fun act(method: String, path: String, status: String? = null) { model.launch { if (act(method, "needs/${n.id}$path") { if (status != null) put("status", status) }) close() } }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
                Text(n.text, style = MaterialTheme.typography.headlineSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(iconOf(n.kind), null, Modifier.size(20.dp)); Text((if (n.kind.isEmpty()) t("Anybody") else t(n.kind)) + " · " + doing(n, live)) }
                if (n.status != "done" && live.info.status == "active") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val big = Modifier.weight(1f).heightIn(min = 52.dp)
                    if (n.status == "taken" && n.people("accepted").size == 1) OutlinedButton({ act("POST", "/next") }, big) { Text(t("Ask somebody else")) }
                    Button({ act("PATCH", "", "done") }, big) { Text(t("Done")) }
                }
            }
            Spacer(Modifier.height(8.dp))
            // Who said no comes last.
            var all by remember { mutableStateOf(false) }; val people = n.people.sortedWith(compareBy<Need.Person> { listOf("accepted", "sent", "done").indexOf(it.status).let { i -> if (i < 0) 9 else i } }.thenByDescending { it.changed_t }); val short = !all && people.size > 8
            for (p in if (short) people.take(6) else people) Item({ Text(who(p.name)) }, supportingContent = { Text(t(said[p.status].orEmpty()) + if (p.status == "sent") "" else " · " + time(p.changed_t)) },
                leadingContent = { Face(p.avatar, 40.dp) }, trailingContent = { Call(live.offers.firstOrNull { it.id == p.offer }?.phone ?: p.phone, p.with) })
            if (short) TextButton({ all = true }, Modifier.padding(horizontal = 4.dp)) { Text(t("Show all {n}", "n" to people.size)) }
            Go(t("On map"), Icons.Default.Map) { close(); desk.look(LatLng(n.lat, n.lng)) }
            Go(t(if (n.status == "done") "Delete" else "Call off"), if (n.status == "done") Icons.Default.Delete else Icons.Default.Cancel, danger = true) { act("DELETE", "") }
        }
    }
}

/** The crosshair is for this person, or without one for a place where help is needed. */
class Aiming(val who: Help?)
/** A place or an area was chosen for something to do. `who`: the person dropped on it, or the one the crosshair was for, is asked first. Otherwise the nearest are.
 *  `search`: the area is to be searched, and volunteers take it by themselves. */
data class Sending(val who: Help?, val at: LatLng, val polygon: List<List<Double>>? = null, val km2: Double = 0.0, val search: Boolean = false, val kind: String = "", val text: String = "", val count: Int = 1)

/** The buttons for the crosshair. */
@Composable fun Targeting(desk: Desk, modifier: Modifier) {
    val a = desk.aiming ?: return
    ElevatedCard(modifier.widthIn(max = 520.dp), RoundedCornerShape(28.dp)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Text(a.who?.let { t("Send {name}", "name" to who(it.name)) } ?: t("New task"), style = MaterialTheme.typography.titleMedium)
            Text(t(if (a.who == null) "Drag the map to where help is needed." else "Drag the map to where they should go."))
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { TextButton({ desk.aiming = null }) { Text(t("Cancel")) }; Button({ desk.aim.at()?.let { desk.aiming = null; desk.order = Sending(a.who, it) } }) { Text(t("Here")) } }
        }
    }
}

/** One form for everything there is to do: what, where, and how many people. On an open area it is about that area. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun NeedForm(live: Live, desk: Desk) {
    val to = desk.order ?: return; val model = LocalModel.current; val o = to.who; val at = to.at; val outline = to.polygon
    val area = remember(to) { if (outline != null) null else live.areas.firstOrNull { a -> a.status == "open" && a.polygon?.let { p -> p.all { it.size == 2 } && Geo.inside(at.latitude, at.longitude, p) } == true } }
    var text by remember(to) { mutableStateOf(to.text.ifEmpty { area?.name.orEmpty() }) }; var whole by remember(to) { mutableStateOf(area != null && to.text.isEmpty()) }; var kind by remember(to) { mutableStateOf(to.kind) }; var count by remember(to) { mutableIntStateOf(to.count) }; var search by remember(to) { mutableStateOf(to.search) }
    FormPage(if (o == null) t("New task") else t("Send {name}", "name" to who(o.name)), t(if (search) "Save" else if (o == null) "Find somebody" else "Send request"), { desk.order = null }, text.isNotBlank(), {
        if (search && outline != null) model.act("POST", "areas") { put("name", text.take(60)); outline(outline) }
        else model.act("POST", "needs") { put("kind", kind); put("text", text); put("count", count); put("lat", at.latitude); put("lng", at.longitude); if (area != null && whole) put("area", area.id); if (o != null) put("offer", o.id); outline?.let { outline(it) } }
            .also { if (it) model.toast = t("We are looking for somebody. You can follow it here.") }
    }) {
        // Another text is another errand: "look into the well" doesn't finish the area.
        Field(text, { text = it; whole = area != null && it.trim() == area.name }, t(if (search) "Area name" else "What should they do there?"), lines = if (search) 1 else 2, hint = if (search) null else if (o == null) t("Look around the old mill") else t("If they cannot go or do not answer in 10 minutes, somebody else is asked."))
        if (outline != null) {
            Hint(t("Area") + ": " + NumberFormat.getInstance(locale).apply { maximumFractionDigits = 2 }.format(to.km2) + " km²")
            if (o == null && to.km2 <= Outline.LARGEST) Toggle(t("This is ground to search"), search, t("Volunteers can take it.")) { search = it }
        } else if (area == null) TextButton({ desk.order = null; desk.draw(false, at, to.copy(kind = kind, text = text, count = count)) }) { Icon(Icons.Default.Draw, null); Spacer(Modifier.width(8.dp)); Text(t("Mark an area instead of a point")) }
        if (area != null) Toggle(t("Search the whole area “{name}”", "name" to area.name.orEmpty()), whole, t("When they are done, the area counts as done.")) { whole = it }
        if (o != null) Hint(o.text + " · " + t("{km} away", "km" to km(Geo.distance(o.lat, o.lng, at.latitude, at.longitude))))
        else if (!search) {
            Text(t("What is needed"), style = MaterialTheme.typography.titleMedium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, icon) in listOf("" to Icons.Default.Group) + kinds) FilterChip(kind == label, { kind = label }, { Text(t(label.ifEmpty { "Anybody" })) }, leadingIcon = { Icon(icon, null, Modifier.size(18.dp)) })
            }
            Stepper(t("How many people are needed?"), t("Everybody close by is told at once. The 20 nearest are also asked in person, and 20 more every 3 minutes until enough have accepted."), count) { count = it.coerceIn(1, 50) }
        }
    }
}

/** Everything that can be done at a place of the map. Everybody sees only what they may do. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun HereMenu(live: Live, desk: Desk) {
    val at = desk.here ?: return; val model = LocalModel.current; val go = starter(); var choosing by remember { mutableStateOf(false) }
    var words by remember { mutableStateOf("") }
    fun pick(what: () -> Unit) { desk.here = null; what() }
    ModalBottomSheet({ desk.here = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        // The nearest first, and with many people by name or by what they offer.
        if (choosing) {
            val free = live.free(at.latitude, at.longitude, words)
            LazyColumn(Modifier.fillMaxHeight(0.88f)) {
                item("title") { Text(t("Send somebody here"), Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge) }
                item("words") { Box(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) { Field(words, { words = it }, t("Name, or what they offer"), icon = Icons.Default.Search) } }
                if (free.isEmpty()) item("nobody") { Text(t("Nobody matches"), Modifier.padding(16.dp)) }
                items(free, { it.id }) { o -> Item({ Text(who(o.name)) }, Modifier.clickable(role = Role.Button) { pick { desk.order = Sending(o, at) } }, supportingContent = { Text(o.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }, trailingContent = { Text(km(Geo.distance(at.latitude, at.longitude, o.lat, o.lng))) }) }
            }
        } else Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            Text(t("What do you want to do here?"), Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge)
            run {
                if (live.staff) {
                    Go(t("New task here"), Icons.Default.PersonPinCircle) { pick { desk.order = Sending(null, at) } }
                    if (live.offers.any { it.job == Help.Job.FREE }) Go(t("Send somebody here"), Icons.AutoMirrored.Filled.DirectionsWalk) { choosing = true }
                    Go(t("Mark an area"), Icons.Default.Draw) { pick { desk.draw(false, at) } }
                }
                Go(t("Report something here"), Icons.Default.AddLocationAlt) { pick { desk.open("report"); desk.place = at } }
                if (live.can.ground) Go(t("Searched without the app"), Icons.Default.CheckBox) { pick { desk.draw(true, at) } }
                Go(t("Directions"), Icons.Default.Directions) { pick { go(web("geo:${at.latitude},${at.longitude}?q=${at.latitude},${at.longitude}")) } }
            }
        }
    }
}
