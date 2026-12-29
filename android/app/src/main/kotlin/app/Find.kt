package app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import org.maplibre.android.geometry.LatLng

private val sorts = Layers.all.filter { it.first != "heat" }.map { (key, name) -> key to if (key == "needs") "Requests" else name } + ("team" to "Members")

/** One search over everything: people, requests, reports, tasks, zones. What is found can be opened, or shown on the map alone. */
@Composable fun Find(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current
    var words by rememberSaveable { mutableStateOf("") }; var sort by rememberSaveable { mutableStateOf<String?>(null) }; var tag by rememberSaveable { mutableStateOf<String?>(null) }
    val said = remember(live, words) { live.find(words) { t(it) } }.filter { it.within(model.area) }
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
                        // Among a hundred alike nobody would know which one it is.
                        model.opened = x.key
                        if (x.lat != null && x.sort == "people") { model.only = setOf(x.key); desk.pin = null }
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

/** Looks like a field over the map, and opens the search over everything. Those who only search get it when there is much to find. */
@Composable fun Finder(live: Live, desk: Desk) {
    if (!LocalModel.current.joined || LocalModel.current.focus != null || desk.drawing || desk.aiming != null || !live.staff && live.pins.size + live.needs.size + live.areas.size + live.tasks.size <= 8) return
    Surface({ desk.open("find") }, Modifier.widthIn(max = 480.dp).fillMaxWidth().heightIn(min = 48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
    Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Icon(Icons.Default.Search, null); Text(t("Find a person, request, report…"), color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
}
/** Tells that the map shows only what was found, and brings the rest back. */
@Composable fun OnlyThese(modifier: Modifier = Modifier) {
    val model = LocalModel.current; val live = model.live
    if (model.only == null && model.me == null && live != null && live.can.join && live.info.status == "active") Surface({ model.asking = Model.Ask.JOIN }, modifier.heightIn(min = 48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
        Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(Icons.Default.PersonAdd, null); Text(t("Join to see the searchers and reports"), Modifier.weight(1f, false)) }
    }
    if (model.area != null) Surface({ model.area = null }, modifier.heightIn(min = 48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
        Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(Icons.Default.HighlightAlt, null); Text(t("Only this area")); Icon(Icons.Default.Close, t("The whole map again")) }
    }
    val only = model.only ?: return
    val one = if (only.size == 1) model.live?.searchers?.firstOrNull { it.found.key in only }?.name else null
    Surface({ model.only = null }, modifier.heightIn(min = 48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
        Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(Icons.Default.FilterList, null); Text(model.quick?.let { "${t(it.label)} · ${only.size}" } ?: if (one != null) t("Only {name} on the map", "name" to who(one)) else t("Only {n} on the map", "n" to only.size), Modifier.weight(1f, false), style = MaterialTheme.typography.titleSmall); Icon(Icons.Default.Close, t("Show everything")) }
    }
}

/** The ready-made filters, those that would leave something on the map. */
@Composable private fun QuickFilters(live: Live, desk: Desk, modifier: Modifier = Modifier, done: () -> Unit = {}) {
    val model = LocalModel.current; val all = remember(live, model.position) { Quick.of(live.staff).map { it to model.found(it).size } }.filter { (q, n) -> n > 0 || q == model.quick }
    if (all.isNotEmpty()) Column(modifier) { Text(t("Show only"), style = MaterialTheme.typography.titleSmall); FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((q, n) in all) FilterChip(q == model.quick, {
            if (q == model.quick) model.only = null else { val x = model.narrow(q); desk.pin = null; done(); desk.look(*x.flatMap { it.at }.filter { it.size == 2 }.map { LatLng(it[0], it[1]) }.toTypedArray()) }
        }, { Text("${t(q.label)} · $n") })
    } }
}

/** As the markers look on the map. */
val layerIcons = mapOf("heat" to Icons.Default.Timeline, "people" to Icons.AutoMirrored.Filled.DirectionsWalk, "pins" to Icons.Default.Flag, "jobs" to Icons.Default.Checklist, "zones" to Icons.Default.Hexagon, "needs" to Icons.Default.LocationOn, "offers" to Icons.Default.Person, "team" to Icons.Default.Group)
@Composable fun LayerForm(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current; var open by rememberSaveable { mutableStateOf<String?>(null) }
    val count = remember(live, model.area) { counts(live, model.area) }
    Page(t("Map layers"), close) { padding ->
        Form(padding) {
            QuickFilters(live, desk, done = close)
            Toggle(t("Satellite"), desk.satellite) { desk.satellite = it }
            HorizontalDivider()
            Column { AreaFilter(live, desk) }
            if (model.layers.less) FilledTonalButton({ model.showAll() }, Modifier.fillMaxWidth()) { Icon(Icons.Default.Refresh, null); Spacer(Modifier.width(8.dp)); Text(t("Show everything")) }
            for ((key, name, team, parts) in kinds(live, model.layers, count)) {
                val must = team == "must"; val on = model.layers[key]
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Toggle(t(name), on, if (must) t("The team always shows it.") else if (team == "team") t("Only the team sees it") else null, layerIcons[key]) { if (must) model.toast = t("The team always shows it.") else model.show(key, it) } }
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

/** Narrows the map and the lists to a place. */
@Composable private fun AreaFilter(live: Live, desk: Desk) {
    val model = LocalModel.current; val area = model.area
    @Composable fun go(icon: ImageVector, label: String, tap: () -> Unit) = TextButton(tap, Modifier.padding(start = 8.dp).heightIn(min = 48.dp)) { Icon(icon, null); Spacer(Modifier.width(8.dp)); Text(label) }
    if (area == null) return go(Icons.Default.HighlightAlt, t("Only in an area")) { desk.filter() }
    Text(t("Only this area") + " · " + t("{n} searchers", "n" to live.searchers.count { it.found.within(area) }), Modifier.padding(horizontal = 20.dp, vertical = 8.dp), style = MaterialTheme.typography.titleSmall)
    go(Icons.Default.Draw, t("Another area")) { desk.filter() }
    go(Icons.Default.Close, t("The whole map again")) { model.area = null }
}

/** How many there are of everything that can be shown, in the area if there is one. */
private fun counts(live: Live, area: List<List<Double>>?) = live.find("") { it }.filter { it.within(area) }.flatMap { it.tags }.groupingBy { it }.eachCount()
private data class Kind(val key: String, val name: String, val team: String?, val parts: List<Pair<String, String>>)
/** What this person can filter. Of the parts only what there is now, or what was switched off. */
private fun kinds(live: Live, layers: Layers, count: Map<String, Int>): List<Kind> {
    val team = live.info.layers.orEmpty()
    return Layers.all.filter { (key) -> live.staff || key != "offers" && team[key] != "team" }.map { (key, name) ->
        Kind(key, name, team[key], if (team[key] == "must") emptyList() else Layers.parts[key].orEmpty().filter { (k) -> key == "heat" || k == "needs:ways" && live.staff || k in count || !layers[k] })
    }
}

private data class Sign(val key: String, val name: String, val icon: ImageVector, val color: Color, val count: Int, val fixed: Boolean)
/** The signs of the map under it on a big screen: what is what, and at the same time the quickest filter. Their names can be hidden. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun Legend(live: Live, modifier: Modifier) {
    val model = LocalModel.current; val layers = model.layers; val named = model.legend; val team = live.info.layers.orEmpty()
    val count = remember(live, model.area) { live.find("") { it }.filter { it.within(model.area) && it.tags.none { tag -> tag == "jobs:done" || tag == "needs:done" || tag == "pins:rejected" } }.groupingBy { if (it.sort == "pins") it.tags[0] else it.sort }.eachCount() }
    val ink = MaterialTheme.colorScheme.onSurface; val violet = colorResource(R.color.violet); val red = colorResource(R.color.red)
    val colors = mapOf("heat" to colorResource(R.color.heat), "people" to colorResource(R.color.live), "jobs" to ink, "zones" to colorResource(R.color.blue), "needs" to colorResource(R.color.asked), "offers" to colorResource(R.color.green))
    val signs = Layers.all.filter { (key) -> live.staff || key != "offers" && team[key] != "team" }.flatMap { (key, name) ->
        val must = team[key] == "must"
        if (key != "pins") { if (key !in count && key != "heat" && layers[key]) emptyList() else listOf(Sign(key, if (key == "needs") "Requests" else name, layerIcons.getValue(key), colors.getValue(key), count[key] ?: 0, must)) }
        else Layers.parts.getValue("pins").filter { (k) -> '.' in k && (k in count || !layers[k]) }.map { (k, label) -> // nothing hides a call for help
            val type = k.drop(5); Sign(k, label, pinIcons[type] ?: Icons.Default.Info, if (type == "sos") red else violet, count[k] ?: 0, must || type == "sos")
        }
    }
    Surface(modifier, RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainerLow, shadowElevation = 6.dp) {
        FlowRow(Modifier.padding(6.dp), Arrangement.Center) {
            for (s in signs) {
                val on = s.fixed || layers.lit(s.key); val label = t(s.name)
                Column(Modifier.width(if (named) 80.dp else 48.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(18.dp)).toggleable(on, enabled = !s.fixed, role = Role.Switch) { for ((k, now) in layers.tapped(s.key)) model.show(k, now) }.semantics { if (!named) contentDescription = label }.padding(vertical = if (named) 6.dp else 9.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
                    Box(Modifier.size(30.dp).alpha(if (on) 1f else 0.35f).background(if (on) s.color else MaterialTheme.colorScheme.outline, CircleShape).border(2.dp, Color.White, CircleShape), Alignment.Center) { Icon(s.icon, null, Modifier.size(16.dp), if (s.color == ink && on) MaterialTheme.colorScheme.surface else Color.White) }
                    if (named) {
                        Text(label, Modifier.padding(horizontal = 2.dp), if (on) ink else MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall, textDecoration = if (on) null else TextDecoration.LineThrough)
                        if (s.count > 0) Text("${s.count}", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            IconButton({ model.legend = !named }) { Icon(if (named) Icons.Default.ExpandMore else Icons.Default.ExpandLess, t("Legend")) }
        }
    }
}

val FILTERS = 300.dp
/** The same filter standing beside the map on a big screen: everything is one tap away. */
@Composable fun Filters(live: Live, desk: Desk, modifier: Modifier) {
    val model = LocalModel.current; val count = remember(live, model.area) { counts(live, model.area) }
    ElevatedCard(modifier.width(FILTERS), RoundedCornerShape(28.dp)) {
        Row(Modifier.padding(start = 20.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(t("Map layers"), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            IconButton({ model.filters = false }) { Icon(Icons.Default.Close, t("Hide")) }
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            QuickFilters(live, desk, Modifier.padding(horizontal = 16.dp))
            if (model.layers.less) TextButton({ model.showAll() }, Modifier.padding(start = 8.dp)) { Icon(Icons.Default.Refresh, null); Spacer(Modifier.width(8.dp)); Text(t("Show everything")) }
            AreaFilter(live, desk)
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            for ((key, name, team, parts) in kinds(live, model.layers, count)) {
                Check(t(name), model.layers[key], icon = layerIcons[key], enabled = team != "must") { model.show(key, it) }
                if (model.layers[key]) for ((k, label) in parts) Check(t(label), model.layers[k], count[k], inset = 28) { model.show(k, it) }
            }
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            Check(t("Satellite"), desk.satellite) { desk.satellite = it }
            Check(t("Group markers that are close together"), model.grouped) { model.grouped = it }
            Hint(t("Searched only means that somebody walked there. The missing person can still be there."), Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
        }
    }
}
@Composable private fun Check(label: String, on: Boolean, count: Int? = null, icon: ImageVector? = null, inset: Int = 0, enabled: Boolean = true, change: (Boolean) -> Unit) =
    Row(Modifier.fillMaxWidth().toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = change).heightIn(min = 44.dp).padding(start = (20 + inset).dp, end = 20.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, Modifier.size(20.dp))
        Text(label, Modifier.weight(1f), style = if (icon != null) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium)
        if (count != null) Text("$count", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Switch(on, null, enabled = enabled)
    }
