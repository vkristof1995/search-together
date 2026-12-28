package app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import core.*
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** The kinds of zones, as on the website. */
class ZoneLook(val kind: String, val label: String, val hint: String, val icon: ImageVector, val color: Int)
val zoneLooks = listOf(
    ZoneLook("danger", "Danger", "Phones warn whoever walks in.", Icons.Default.Warning, R.color.red),
    ZoneLook("closed", "No entry", "Private ground, police at work. Phones warn here too.", Icons.Default.Block, R.color.violet),
    ZoneLook("likely", "Probably here", "Last phone signal, or where they might have gone.", Icons.Default.MyLocation, R.color.go),
    ZoneLook("base", "Meeting point", "Parking, food, first aid.", Icons.Default.Flag, R.color.teal),
)
/** A newer kind is at least shown. */
fun lookOf(kind: String) = zoneLooks.firstOrNull { it.kind == kind } ?: ZoneLook(kind, "Other", "", Icons.Default.Place, R.color.ink)

/** The one question after an outline was drawn. */
@Composable fun What(desk: Desk) {
    val o = desk.draft ?: return SideEffect { desk.page = null }; var kind by remember { mutableStateOf<String?>(null) }
    kind?.let { return ZoneForm(it, o.polygon, null, { kind = null }) { desk.page = null; desk.draft = null } }
    fun task(search: Boolean) { val p = o.polygon; desk.order = Sending(null, LatLng(p.map { it[0] }.average(), p.map { it[1] }.average()), p, o.km2, search); desk.page = null; desk.draft = null }
    Page(t("What is this?"), { desk.page = null }) { padding ->
        Column(Modifier.padding(padding)) {
            val fits = o.fits(Outline.LARGEST)
            Item({ Text(t("Area to search")) }, if (fits) Modifier.clickable(role = Role.Button) { task(true) } else Modifier, supportingContent = { Text(if (fits) t("Volunteers can take it.") else t("The area is too large (max. {max} km²).", "max" to Outline.LARGEST.toInt())) },
                leadingContent = { Icon(Icons.AutoMirrored.Filled.DirectionsWalk, null, tint = if (fits) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline) })
            Item({ Text(t("Something else to do here")) }, Modifier.clickable(role = Role.Button) { task(false) }, supportingContent = { Text(t("The nearest helpers are asked.")) }, leadingContent = { Icon(Icons.Default.PersonPinCircle, null, tint = colorResource(R.color.asked)) })
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            for (z in zoneLooks) Item({ Text(t(z.label)) }, Modifier.clickable(role = Role.Button) { kind = z.kind }, supportingContent = { Text(t(z.hint)) }, leadingContent = { Icon(z.icon, null, tint = colorResource(z.color)) })
        }
    }
}
/** Name and description of a zone, new or old. */
@Composable fun ZoneForm(first: String, polygon: List<List<Double>>, old: Zone?, close: () -> Unit, done: () -> Unit) {
    val model = LocalModel.current; var kind by remember { mutableStateOf(first) }; var name by remember { mutableStateOf(old?.name.orEmpty()) }; var note by remember { mutableStateOf(old?.note.orEmpty()) }; var saved by remember { mutableStateOf(false) }
    FormPage(t(lookOf(kind).label), t("Save"), { if (saved) done() else close() }, name.isNotBlank(), {
        model.act(if (old == null) "POST" else "PATCH", if (old == null) "zones" else "zones/${old.id}") { put("kind", kind); put("name", name.take(60)); put("note", note.take(200)); if (old == null) outline(polygon) }.also { saved = it }
    }) {
        if (old != null) Choice(t("What is this?"), zoneLooks.map { it.kind to it.label }, kind) { kind = it }
        Field(name, { name = it }, t("Name"))
        Field(note, { note = it }, t("Description"), lines = 2, hint = t(lookOf(kind).hint).ifEmpty { null })
    }
}
/** A zone tapped on the map or in the list. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ZoneCard(live: Live, desk: Desk) {
    val model = LocalModel.current; val z = live.zones.firstOrNull { it.id == desk.zone }; val close = { desk.zone = null }; var editing by remember { mutableStateOf(false) }; var deleting by remember { mutableStateOf(false) }
    if (z == null) return SideEffect(close)
    if (editing) return ZoneForm(z.kind, z.polygon, z, { editing = false }, close)
    val look = lookOf(z.kind)
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(bottom = 16.dp)) {
            Item({ Text(z.name, style = MaterialTheme.typography.titleLarge) }, supportingContent = { Text(t(look.label)) }, leadingContent = { Icon(look.icon, null, tint = colorResource(look.color)) })
            if (!z.note.isNullOrEmpty()) Text(z.note!!, Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) else if (look.hint.isNotEmpty()) Hint(t(look.hint), Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
            if (live.staff) {
                Go(t("Edit"), Icons.Default.Edit) { editing = true }
                Go(t("Delete"), Icons.Default.Delete, danger = true) { deleting = true }
            }
        }
    }
    if (deleting) Confirm(t("Delete it?"), z.name, t("Delete"), true, { deleting = false }) { model.launch { if (act("DELETE", "zones/${z.id}")) close() } }
}
/** One tap on a report: a circle around it that everybody sees. Its name and kind can be changed later. */
suspend fun Model.zoneFrom(p: Pin, lat: Double, lng: Double, other: String) {
    val danger = p.type == "danger"; val words = p.text.orEmpty().trim()
    if (!act("POST", "zones") {
        put("kind", if (danger) "danger" else if (p.type == "meeting") "base" else "likely"); put("name", if (words.isEmpty()) other else words.take(60)); put("note", words.drop(60).take(200))
        outline(Outline.around(lat, lng, if (danger) 100.0 else 250.0))
    }) return
    if (p.status == "open") change("pins", p.id, "verified")
    toast = t("It is on the map now. Tap it to change it.")
}

/** What the map shows. */
data class Layers(val heat: Boolean = true, val people: Boolean = true, val pins: Boolean = true, val jobs: Boolean = true, val zones: Boolean = true, val needs: Boolean = true, val offers: Boolean = true) {
    operator fun get(key: String) = when (key) { "heat" -> heat; "people" -> people; "pins" -> pins; "jobs" -> jobs; "zones" -> zones; "needs" -> needs; else -> offers }
    companion object {
        val all = listOf("heat" to "Searched ground", "people" to "Searchers", "pins" to "Reports", "jobs" to "Tasks", "zones" to "Zones", "needs" to "Requests and who goes where", "offers" to "Offers of help")
        /** What the team forces comes first, then what this person chose, then what the team suggests. */
        fun of(team: Map<String, String>, own: Map<String, Boolean>): Layers {
            fun on(key: String) = team[key] == "must" || (own[key] ?: (team[key] != "off"))
            return Layers(on("heat"), on("people"), on("pins"), on("jobs"), on("zones"), on("needs"), on("offers"))
        }
    }
}
/** As the markers look on the map. */
private val layerIcons = mapOf("heat" to Icons.Default.Timeline, "people" to Icons.AutoMirrored.Filled.DirectionsWalk, "pins" to Icons.Default.Flag, "jobs" to Icons.Default.Checklist, "zones" to Icons.Default.Hexagon, "needs" to Icons.Default.LocationOn, "offers" to Icons.Default.Person)
@Composable fun LayerForm(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current; val team = live.info.layers.orEmpty()
    Page(t("Map layers"), close) { padding ->
        Form(padding) {
            Toggle(t("Satellite"), desk.satellite) { desk.satellite = it }
            HorizontalDivider()
            for ((key, name) in Layers.all) if (live.staff || key != "offers" && team[key] != "team")
                Toggle(t(name), model.layers[key], if (team[key] == "must") t("The team always shows it.") else if (team[key] == "team") t("Only the team sees it") else null, layerIcons[key]) { if (team[key] == "must") model.toast = t("The team always shows it.") else model.show(key, it) }
            HorizontalDivider()
            Toggle(t("Group markers that are close together"), model.grouped, t("One circle shows how many there are, instead of small dots.")) { model.grouped = it }
            Hint(t("Searched only means that somebody walked there. The missing person can still be there."))
        }
    }
}
/** One of a few, in a menu. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Choice(name: String, all: List<Pair<String, String>>, value: String, change: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(open, { open = it }) {
        OutlinedTextField(all.firstOrNull { it.first == value }?.let { t(it.second) }.orEmpty(), {}, Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text(name) }, trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) })
        ExposedDropdownMenu(open, { open = false }) { for ((id, label) in all) DropdownMenuItem({ Text(t(label)) }, { change(id); open = false }) }
    }
}
