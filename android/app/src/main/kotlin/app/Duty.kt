package app

import android.Manifest
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Message
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import java.text.Normalizer
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** Sending helpers, like a courier service of volunteers: whoever is available gets a request, and accepts it or not. */

const val AVAILABLE = "You get a request each time, and you decide. Until you turn it off, the team sees on the map where you are. You can still search on your own."

@Composable private fun shade(job: Help.Job?) = colorResource(when (job) { Help.Job.FREE -> R.color.green; Help.Job.ASKED -> R.color.asked; Help.Job.MOVING -> R.color.blue; null -> R.color.gone })

/** What somebody available is doing, in words. */
private fun doing(o: Help): String {
    val at = o.at_t; val g = o.order
    val seen = if (at != null && System.currentTimeMillis() - at > 5 * 60_000) " · " + t("last seen {when}", "when" to time(at)) else ""
    return when (g?.status) {
        null -> t("available")
        "sent" -> t("asked {when}: {place}", "when" to time(g.t), "place" to g.text)
        "accepted" -> t("on the way, {km} left: {place}", "km" to km(Geo.distance(o.lat, o.lng, g.lat, g.lng)), "place" to g.text)
        "declined" -> t("can’t go: {place}", "place" to g.text)
        else -> t("done: {place}", "place" to g.text)
    } + seen
}

/** For the helper, always in sight: that the team sees them, how to stop it, and where they are needed. */
@Composable fun DutyCard(live: Live, desk: Desk) {
    val model = LocalModel.current; val go = starter(); val o = live.duty ?: return; val g = o.order
    var giving by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    if (g == null || o.job == Help.Job.FREE) return Available(live.info.id, t("You are available"))
    val asked = o.job == Help.Job.ASKED; val here = model.position; val c = MaterialTheme.colorScheme
    fun answer(status: String) { busy = true; model.launch { if (act("PATCH", "orders/${g.id}") { put("status", status) } && status == "done") toast = t("Thank you!"); busy = false } }
    Card(Modifier.fillMaxWidth(), RoundedCornerShape(24.dp), CardDefaults.cardColors(if (asked) c.tertiaryContainer else c.primaryContainer)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Column {
                Text(t(if (asked) "The team needs you" else "On your way") + " · " + km(Geo.distance(here?.lat ?: o.lat, here?.lng ?: o.lng, g.lat, g.lng)), style = MaterialTheme.typography.labelLarge)
                Text(g.text, style = MaterialTheme.typography.titleLarge)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val big = Modifier.weight(1f).heightIn(min = 52.dp)
                if (asked) { Button({ answer("accepted") }, big, !busy) { Text(t("I’m going")) }; OutlinedButton({ answer("declined") }, big, !busy) { Text(t("I can’t")) } }
                else { Button({ go(web("geo:${g.lat},${g.lng}?q=${g.lat},${g.lng}")) }, big) { Text(t("Directions")) }; OutlinedButton({ answer("done") }, big, !busy) { Text(t("Done")) } }
            }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                TextButton({ desk.look(LatLng(g.lat, g.lng)) }) { Text(t("On map")) }
                if (!asked) TextButton({ giving = true }) { Text(t("I can’t go after all")) }
            }
        }
    }
    if (giving) Confirm(t("I can’t go after all"), t("The team is told, and can send somebody else."), t("I can’t"), close = { giving = false }) { answer("declined") }
}

/** Says that the team can see this person, with the way to stop it in one tap. */
@Composable fun Available(id: String, title: String) {
    val model = LocalModel.current
    Card(Modifier.fillMaxWidth(), RoundedCornerShape(24.dp), CardDefaults.cardColors(MaterialTheme.colorScheme.secondaryContainer)) {
        Row(Modifier.padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(Icons.Default.Circle, null, Modifier.size(14.dp), colorResource(R.color.live))
            Column(Modifier.weight(1f)) { Text(title, style = MaterialTheme.typography.titleMedium); Text(t("The team sees where you are, also with the screen off."), style = MaterialTheme.typography.bodySmall) }
            OutlinedButton({ model.launch { if (available(false, id)) toast = t("The team no longer sees where you are.") } }) { Text(t("Turn off")) }
        }
    }
}

/** The question for the place, right after the person has said that they are available. */
@Composable fun AskForPlace() {
    val model = LocalModel.current
    val ask = rememberLauncherForActivityResult(RequestMultiplePermissions()) { model.placeAnswered() }
    LaunchedEffect(model.askPlace) { if (model.askPlace) ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
}

// for the team

/** Everybody who offered help, those who can be sent first. */
fun LazyListScope.resources(live: Live, desk: Desk) {
    val ready = live.offers.filter { it.job != null }
    item { Heading(t("Resources") + " · " + live.offers.size) }
    if (ready.isNotEmpty()) item("board") {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((job, name) in listOf(Help.Job.FREE to "available", Help.Job.ASKED to "asked", Help.Job.MOVING to "on the way"))
                    Surface(Modifier.weight(1f).semantics(mergeDescendants = true) {}, RoundedCornerShape(16.dp), MaterialTheme.colorScheme.surfaceContainerHigh) {
                        Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) { Text("${ready.count { it.job == job }}", color = shade(job), style = MaterialTheme.typography.headlineSmall); Text(t(name), maxLines = 1, style = MaterialTheme.typography.labelMedium) }
                    }
            }
            Hint(t("Drag somebody on the map to where they are needed, or onto an area."))
        }
    }
    item("query") { if (live.offers.isEmpty()) Text(t("Offers appear here as people volunteer."), Modifier.padding(16.dp)) else Box(Modifier.padding(horizontal = 16.dp)) { Field(desk.query, { desk.query = it }, t("What do you need?")) } }
    items(live.offers.filter { desk.query.trim().fold() in it.text.fold() }.sortedWith(compareBy<Help> { if (it.job != null) 0 else if (it.status == "contacted") 2 else 1 }.thenBy { away(live, it) }), { "offer" + it.id }) { o ->
        Item({ Text(o.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }, Modifier.clickable { desk.help = o.id },
            supportingContent = { Text(who(o.name) + " · " + if (o.job != null) doing(o) else km(away(live, o)) + if (o.status == "contacted") " · " + t("contacted") else "") },
            leadingContent = { Icon(Icons.Default.Circle, null, Modifier.size(14.dp), shade(o.job)) }, trailingContent = { Call(o.phone) })
    }
}
/** Without accents: "dron" also finds "drón". */
private fun String.fold() = Normalizer.normalize(this, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase()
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
                if (job != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Default.Circle, null, Modifier.size(12.dp), shade(job)); Text(doing(o)) }
                if (job != null && live.info.status == "active") Big(t("Send somewhere")) { close(); desk.look(LatLng(o.lat, o.lng)); desk.aiming = o }
            }
            Spacer(Modifier.height(8.dp))
            if (g != null && (job == Help.Job.ASKED || job == Help.Job.MOVING)) Go(t("Call off"), Icons.Default.Cancel, danger = true) { model.launch { act("DELETE", "orders/${g.id}") } }
            Go(t("Call"), Icons.Default.Call) { go(dial(o.phone)) }
            Go(t("Text message"), Icons.AutoMirrored.Filled.Message) { go(Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", o.phone, null))) }
            Go(t("On map"), Icons.Default.Map) { close(); desk.look(LatLng(o.lat, o.lng)) }
            Go(t(if (o.status == "open") "Mark as contacted" else "Not contacted yet"), if (o.status == "open") Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked) { model.launch { change("offers", o.id, if (o.status == "open") "contacted" else "open") } }
        }
    }
}

/** The buttons for the crosshair, to show where somebody should go. */
@Composable fun Targeting(desk: Desk, modifier: Modifier) {
    val o = desk.aiming ?: return
    ElevatedCard(modifier.widthIn(max = 520.dp), RoundedCornerShape(28.dp)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Text(t("Send {name}", "name" to who(o.name)), style = MaterialTheme.typography.titleMedium)
            Text(t("Drag the map to where they should go."))
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { TextButton({ desk.aiming = null }) { Text(t("Cancel")) }; Button({ desk.aim.at()?.let { desk.aiming = null; desk.order = o to it } }) { Text(t("Here")) } }
        }
    }
}

/** Dropped on a place, or shown with the crosshair: what should they do there? On an open area it is about that area. */
@Composable fun OrderForm(live: Live, desk: Desk) {
    val (o, at) = desk.order ?: return; val model = LocalModel.current
    val area = remember(o, at) { live.areas.firstOrNull { a -> a.status == "open" && a.polygon?.let { p -> p.all { it.size == 2 } && Geo.inside(at.latitude, at.longitude, p) } == true } }
    var text by rememberSaveable(o.id) { mutableStateOf(area?.name.orEmpty()) }; var whole by rememberSaveable(o.id) { mutableStateOf(area != null) }
    FormPage(t("Send {name}", "name" to who(o.name)), t("Send request"), { desk.order = null }, text.isNotBlank(), {
        model.act("POST", "orders") { put("offer", o.id); put("text", text); put("lat", at.latitude); put("lng", at.longitude); if (area != null && whole) put("area", area.id) }.also { if (it) model.toast = t("Asked. You will see the answer here.") }
    }) {
        Hint(o.text + " · " + t("{km} away", "km" to km(Geo.distance(o.lat, o.lng, at.latitude, at.longitude))))
        // Another text is another errand: "look into the well" doesn't finish the area.
        Field(text, { text = it; whole = area != null && it.trim() == area.name }, t("What should they do there?"), lines = 2, hint = t("They get a notification, and accept it or not."))
        if (area != null) Toggle(t("Search the whole area “{name}”", "name" to area.name.orEmpty()), whole, t("When they are done, the area counts as done.")) { whole = it }
    }
}
