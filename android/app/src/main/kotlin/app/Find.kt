package app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import org.maplibre.android.geometry.LatLng

private val sorts = Layers.all.filter { it.first != "heat" }.map { (key, name) -> key to if (key == "needs") "Requests" else name } + ("team" to "Members")

/** One search over everything: people, requests, reports, tasks, zones. What is found can be opened, or shown on the map alone. */
@Composable fun Find(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current
    var words by rememberSaveable { mutableStateOf("") }; var sort by rememberSaveable { mutableStateOf<String?>(null) }; var tag by rememberSaveable { mutableStateOf<String?>(null) }
    val said = remember(live, words) { live.find(words) { t(it) } }
    val found = said.filter { (sort == null || it.sort == sort) && (tag == null || tag in it.tags) }
    val placed = found.filter { it.lat != null && it.lng != null }
    val field = remember { FocusRequester() }
    LaunchedEffect(Unit) { field.requestFocus() }
    Page(t("Find"), close, bottom = {
        if (placed.isNotEmpty() && (words.isNotBlank() || sort != null)) Button({ close(); desk.pin = null; model.only = placed.map { it.key }.toSet(); desk.look(*placed.map { LatLng(it.lat!!, it.lng!!) }.toTypedArray()) },
            Modifier.navigationBarsPadding().padding(16.dp).fillMaxWidth().heightIn(min = 56.dp)) { Icon(Icons.Default.Map, null); Spacer(Modifier.width(8.dp)); Text(t("Only these on the map ({n})", "n" to placed.size), style = MaterialTheme.typography.titleMedium) }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            OutlinedTextField(words, { words = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp).focusRequester(field), placeholder = { Text(t("Name, word, phone number")) }, singleLine = true, shape = CircleShape,
                leadingIcon = { Icon(Icons.Default.Search, null) }, trailingIcon = if (words.isEmpty()) null else ({ IconButton({ words = "" }) { Icon(Icons.Default.Close, t("Delete")) } }))
            Chips(listOf(Triple(null, "All", said.size)) + sorts.map { (key, name) -> Triple(key, name, said.count { it.sort == key }) }.filter { it.third > 0 || it.first == sort }, sort) { sort = if (it == sort) null else it; tag = null }
            val parts = Layers.parts[sort].orEmpty().map { (key, name) -> Triple(key, name, said.count { it.sort == sort && key in it.tags }) }.filter { it.third > 0 || it.first == tag }
            if (parts.size > 1) Chips(parts, tag) { tag = if (it == tag) null else it }
            LazyColumn(Modifier.weight(1f)) {
                if (found.isEmpty()) item { Hint(t("Nothing like this."), Modifier.padding(24.dp)) }
                for ((key, name) in sorts) {
                    val all = found.filter { it.sort == key }
                    if (all.isEmpty()) continue
                    if (sort == null) item(key) { Heading("${t(name)} · ${all.size}") }
                    items(if (sort == null) all.take(4) else all, { it.key }) { x -> Row(x) { close(); if (x.sort == "team") desk.talk = x.id else {
                        // Among a hundred alike nobody would know which one it is, and a hidden one would not be there at all.
                        if (x.lat != null && (x.sort == "people" || !model.layers.shows(x))) { model.only = setOf(x.key); desk.pin = null }
                        desk.point(about(x, live), live)
                    } } }
                    if (sort == null && all.size > 4) item("$key all") { TextButton({ sort = key; tag = null }, Modifier.padding(horizontal = 8.dp)) { Text(t("Show all {n}", "n" to all.size)) } }
                }
            }
        }
    }
}
private fun about(x: Found, live: Live) = About(when (x.sort) { "people" -> "walk"; "pins" -> "pin"; "needs" -> "need"; "offers" -> "offer"; "zones" -> "zone"; else -> if (live.areas.any { it.id == x.id }) "area" else "task" }, x.id)
@Composable private fun Chips(all: List<Triple<String?, String, Int>>, on: String?, tap: (String?) -> Unit) = Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
    for ((key, name, n) in all) FilterChip(key == on, { tap(key) }, { Text("${t(name)}  $n") }, leadingIcon = layerIcons[key]?.let { { Icon(it, null, Modifier.size(FilterChipDefaults.IconSize)) } })
}
@Composable private fun Row(x: Found, open: () -> Unit) = Item(
    { Text(who(x.title).ifEmpty { t("Searcher") }, maxLines = 2, overflow = TextOverflow.Ellipsis) }, Modifier.clickable(onClick = open),
    supportingContent = if (x.text.isEmpty()) null else ({ Text(x.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }),
    leadingContent = { Icon(icon(x), null, tint = if (x.calls) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary) },
)
/** The same as on the map. */
private fun icon(x: Found) = x.tags.firstOrNull().orEmpty().substringAfter('.', "").let { part -> when (x.sort) {
    "pins" -> pinIcons[part] ?: Icons.Default.Info
    "needs" -> iconOf(part)
    "zones" -> lookOf(part).icon
    "offers" -> iconOf(when (x.tags.first()) { "offers:free" -> Help.Job.FREE; "offers:asked" -> Help.Job.ASKED; "offers:moving" -> Help.Job.MOVING; else -> null })
    else -> layerIcons[x.sort] ?: Icons.Default.Info
} }

/** Looks like a field, and opens the search over everything. */
@Composable fun Finder(open: () -> Unit) = Surface(open, Modifier.fillMaxWidth().heightIn(min = 52.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
    Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Icon(Icons.Default.Search, null); Text(t("Find a person, request, report…"), color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
}
/** Tells that the map shows only what was found, and brings the rest back. */
@Composable fun OnlyThese(modifier: Modifier = Modifier) {
    val model = LocalModel.current; val only = model.only ?: return
    val one = if (only.size == 1) model.live?.searchers?.firstOrNull { it.found.key in only }?.name else null
    Surface({ model.only = null }, modifier.heightIn(min = 48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
        Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(Icons.Default.FilterList, null); Text(if (one != null) t("Only {name} on the map", "name" to who(one)) else t("Only {n} on the map", "n" to only.size), Modifier.weight(1f, false), style = MaterialTheme.typography.titleSmall); Icon(Icons.Default.Close, t("Show everything")) }
    }
}

/** As the markers look on the map. */
val layerIcons = mapOf("heat" to Icons.Default.Timeline, "people" to Icons.AutoMirrored.Filled.DirectionsWalk, "pins" to Icons.Default.Flag, "jobs" to Icons.Default.Checklist, "zones" to Icons.Default.Hexagon, "needs" to Icons.Default.LocationOn, "offers" to Icons.Default.Person, "team" to Icons.Default.Group)
@Composable fun LayerForm(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current; val team = live.info.layers.orEmpty(); var open by rememberSaveable { mutableStateOf<String?>(null) }
    val count = remember(live) { live.find("") { it }.flatMap { it.tags }.groupingBy { it }.eachCount() }
    Page(t("Map layers"), close) { padding ->
        Form(padding) {
            Toggle(t("Satellite"), desk.satellite) { desk.satellite = it }
            HorizontalDivider()
            if (model.layers.less) FilledTonalButton({ model.showAll() }, Modifier.fillMaxWidth()) { Icon(Icons.Default.Refresh, null); Spacer(Modifier.width(8.dp)); Text(t("Show everything")) }
            for ((key, name) in Layers.all) if (live.staff || key != "offers" && team[key] != "team") {
                val must = team[key] == "must"; val on = model.layers[key]
                // Only what there is now, or what was switched off.
                val parts = if (must) emptyList() else Layers.parts[key].orEmpty().filter { (k) -> key == "heat" || k == "needs:ways" && live.staff || k in count || !model.layers[k] }
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Toggle(t(name), on, if (must) t("The team always shows it.") else if (team[key] == "team") t("Only the team sees it") else null, layerIcons[key]) { if (must) model.toast = t("The team always shows it.") else model.show(key, it) } }
                        if (parts.isEmpty()) Spacer(Modifier.width(48.dp)) else IconButton({ open = if (open == key) null else key }) { Icon(if (open == key) Icons.Default.ExpandLess else Icons.Default.ExpandMore, t(name) + ": " + t("Details")) }
                    }
                    if (open == key && on) Column(Modifier.padding(start = 40.dp, end = 48.dp)) { for ((k, label) in parts) Toggle(t(label) + (count[k]?.let { "  $it" } ?: ""), model.layers[k]) { model.show(k, it) } }
                }
            }
            HorizontalDivider()
            Toggle(t("Group markers that are close together"), model.grouped, t("One circle shows how many there are, instead of small dots.")) { model.grouped = it }
            Hint(t("Searched only means that somebody walked there. The missing person can still be there."))
        }
    }
}
