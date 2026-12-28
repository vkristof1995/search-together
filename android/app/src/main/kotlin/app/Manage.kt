package app

import android.Manifest
import android.content.pm.PackageManager
import android.location.LocationManager
import android.provider.OpenableColumns
import android.text.format.Formatter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import core.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import org.maplibre.android.geometry.LatLng

/** Forms that start, describe, protect and close a search, and what surrounds them. */

@Serializable private data class New(val id: String)

/** As many as they like, about anything, each with a picture if there is one. The picture goes up as soon as it is chosen, so the form only remembers its name. */
@Composable private fun FactFields(facts: List<Fact>, change: (List<Fact>) -> Unit) {
    val model = LocalModel.current; val now by rememberUpdatedState(facts)
    Text(t("Other details"), style = MaterialTheme.typography.titleMedium)
    Hint(t("Anything that can help, for example a licence plate with a photo of the car.") + " " + t("Shown to those who have joined the search, not on the public page, poster or shared picture."))
    facts.forEachIndexed { i, f -> key(i) {
        fun set(x: Fact) = change(now.toMutableList().also { if (i < it.size) it[i] = x })
        Card { Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Field(f.label, { set(now[i].copy(label = it)) }, t("Name, for example licence plate"))
            Field(f.value, { set(now[i].copy(value = it)) }, t("Value"), lines = 2)
            if (f.photo != null) Photo(f.photo)
            var busy by remember { mutableStateOf(false) }
            val (pick, camera) = photos { x -> busy = true; model.launch { attempt { val name = upload(x); if (i < now.size) set(now[i].copy(photo = name)) }; busy = false } }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(pick, enabled = !busy) { Text(t(if (f.photo == null) "Add a photo" else "Another photo")) }
                if (camera != null) IconButton(camera, enabled = !busy) { Icon(Icons.Default.PhotoCamera, t("Camera")) }
                if (busy) CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 3.dp)
            }
            Toggle(t("Only the team sees it"), f.staff) { set(now[i].copy(staff = it)) }
            TextButton({ change(now.filterIndexed { k, _ -> k != i }) }, enabled = !busy) { Text(t("Delete"), color = MaterialTheme.colorScheme.error) }
        } }
    } }
    OutlinedButton({ change(facts + Fact()) }, Modifier.fillMaxWidth()) { Icon(Icons.Default.Add, null); Spacer(Modifier.width(8.dp)); Text(t("Add a detail")) }
}

/** Starts a new search (`old` is null) or changes the details of one. */
@Composable fun CaseForm(now: Case?, close: () -> Unit) {
    // As it was when the form was opened: somebody else may change it in the meantime.
    val first = rememberSaveable { if (now == null) "" else json.encodeToString(now) }; val old: Case? = remember { if (first.isEmpty()) null else json.decodeFromString<Case>(first) }
    val model = LocalModel.current; val context = LocalContext.current
    var name by rememberSaveable { mutableStateOf(old?.name.orEmpty()) }; var age by rememberSaveable { mutableStateOf(old?.age?.toString().orEmpty()) }
    var seen by rememberSaveable { mutableLongStateOf(old?.seen_at?.toLong() ?: System.currentTimeMillis()) }; var place by rememberSaveable { mutableStateOf(old?.seen_place.orEmpty()) }
    var clothing by rememberSaveable { mutableStateOf(old?.clothing.orEmpty()) }; var text by rememberSaveable { mutableStateOf(old?.description.orEmpty()) }
    var health by rememberSaveable { mutableStateOf(old?.health.orEmpty()) }; var police by rememberSaveable { mutableStateOf(old?.police_ref.orEmpty()) }
    var facts by rememberSaveable(stateSaver = androidx.compose.runtime.saveable.Saver<List<Fact>, String>({ json.encodeToString(it) }, { json.decodeFromString<List<Fact>>(it) })) { mutableStateOf(old?.facts.orEmpty()) }
    var photo by rememberPhoto(); var allowed by rememberSaveable { mutableStateOf(false) }
    val start = remember {
        val here = if (context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) null
            else context.getSystemService(LocationManager::class.java).run { getProviders(true).firstNotNullOfOrNull { getLastKnownLocation(it) } }
        if (old != null) LatLng(old.seen_lat, old.seen_lng) else here?.let { LatLng(it.latitude, it.longitude) } ?: LatLng(47.4979, 19.0402)
    }
    var at by rememberSaveable { mutableStateOf(start) }; val once = rememberSaveable { onceKey() } // sent again after a lost answer, it is still one search
    FormPage(t(if (old == null) "Someone is missing" else "Edit details"), t(if (old == null) "Start the search" else "Save"), close, name.isNotBlank() && (old != null || allowed) && facts.all { it.ready }, {
        model.attempt {
            val picture = photo?.let { model.upload(it) }
            val all = buildJsonObject {
                put("name", name.trim()); put("age", age.trim().toIntOrNull()); put("seen_at", seen); put("seen_lat", at.latitude); put("seen_lng", at.longitude); put("seen_place", place)
                put("clothing", clothing); put("description", text); put("health", health); put("police_ref", police); if (picture != null) put("photo", picture)
                put("facts", json.encodeToJsonElement(facts.filter { !it.empty }))
            }
            // Only what was changed here, so that two people can edit at the same time.
            val same = if (old == null) emptySet() else buildSet {
                if (name.trim() == old.name) add("name"); if (age.trim().toIntOrNull() == old.age) add("age"); if (seen == old.seen_at.toLong()) add("seen_at"); if (Geo.distance(at.latitude, at.longitude, old.seen_lat, old.seen_lng) < 1) { add("seen_lat"); add("seen_lng") }
                if (place == old.seen_place.orEmpty()) add("seen_place"); if (clothing == old.clothing.orEmpty()) add("clothing"); if (text == old.description.orEmpty()) add("description"); if (health == old.health.orEmpty()) add("health"); if (police == old.police_ref.orEmpty()) add("police_ref"); if (facts.filter { !it.empty } == old.facts) add("facts")
            }
            val body: JsonObjectBuilder.() -> Unit = { for ((k, v) in all) if (k !in same) put(k, v); if (old == null) put("once", once) }
            if (old != null) { if (all.keys != same) model.server.post("/api/cases/${old.id}", "PATCH", body) }
            else { val new = decode<New>(model.server.post("/api/cases", body = body)); model.refresh(); model.open(new.id) }
        }
    }) {
        if (old == null) { Emergency(); Hint(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) }
        PhotoField(t("Picture"), old?.photo, photo) { photo = it }
        Field(name, { name = it }, t("Name"))
        Field(age, { age = it }, t("Age"), KeyboardType.Number)
        WhenField(t("Last seen"), seen) { seen = it }
        Field(place, { place = it }, t("Town, street, landmark"))
        Place(null, at) { at = it }
        Field(clothing, { clothing = it }, t("Clothing"), lines = 2)
        Field(text, { text = it }, t("Height, hair, distinguishing marks, where they may be heading"), lines = 3)
        Field(police, { police = it }, t("Police case number"))
        Field(health, { health = it }, t("Health"), lines = 2, hint = t("Under “Who sees what” you decide who can read this. By default only the team."))
        FactFields(facts) { facts = it }
        if (old == null) Toggle(t("I am a relative, or acting at their request"), allowed, t("I may share these details and the photo, and I know that they become public. We don’t look for people who are fleeing abuse. Misuse gets reported.")) { allowed = it }
    }
}

@Composable fun Privacy(now: Settings?, close: () -> Unit) {
    val model = LocalModel.current; val first = remember { now }; var s by remember { mutableStateOf(now ?: Settings.balanced) }
    var picked by remember { mutableStateOf(false) } // one of the three as a whole
    FormPage(t("Who sees what"), t("Save"), close, submit = {
        // Only what was changed: another admin may have protected the place while this was open.
        val all = json.encodeToJsonElement(s).jsonObject; val old = first?.let { json.encodeToJsonElement(it).jsonObject }.orEmpty()
        val changes = all.filter { (k, v) -> picked || old[k] != v }
        changes.isEmpty() || model.act("POST", "settings") { for ((k, v) in changes) put(k, v) }
    }) {
        for ((name, hint, preset) in listOf(Triple("Open", "For a well-known, simple search", Settings.open), Triple("Balanced", "Health and unchecked reports stay with the team", Settings.balanced), Triple("Protected", "If someone may want to harm them: strangers see neither the place nor the map", Settings.protected)))
            Row(Modifier.fillMaxWidth().selectable(s == preset, role = Role.RadioButton) { s = preset; picked = true }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) { RadioButton(s == preset, null); Column { Text(t(name), style = MaterialTheme.typography.titleMedium); Hint(t(hint)) } }
        Hint(t("Anyone can join, even anonymously. If someone dangerous may be watching, choose “approved volunteers”."))
        HorizontalDivider()
        Text(t("Fine-tune"), style = MaterialTheme.typography.titleMedium)
        Level("Exact place last seen", s.place) { s = s.copy(place = it); picked = false }
        Level("Health", s.health) { s = s.copy(health = it); picked = false }
        Level("Where searchers are", s.people) { s = s.copy(people = it); picked = false }
        Level("Searched ground, tasks", s.ground) { s = s.copy(ground = it); picked = false }
        Level("Reports", s.reports) { s = s.copy(reports = it); picked = false }
        Level("Chat", s.chat, 1) { s = s.copy(chat = it); picked = false }
        Toggle(t("The team checks reports first"), s.review, t("Volunteers see a sighting only after it is confirmed.")) { s = s.copy(review = it); picked = false }
        Toggle(t("Hide everything once closed"), s.hide_closed, t("Name, photo and map disappear for everyone but the team.")) { s = s.copy(hide_closed = it); picked = false }
    }
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Level(name: String, value: Int, from: Int = 0, change: (Int) -> Unit) {
    val names = listOf("Everyone", "Joined volunteers", "Approved volunteers", "Team"); var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(open, { open = it }) {
        OutlinedTextField(t(names[value]), {}, Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text(t(name)) }, trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) })
        ExposedDropdownMenu(open, { open = false }) { for (i in from..3) DropdownMenuItem({ Text(t(names[i])) }, { change(i); open = false }) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ContactForm(close: () -> Unit) {
    val model = LocalModel.current
    var kind by rememberSaveable { mutableStateOf("link") }; var title by rememberSaveable { mutableStateOf("") }; var value by rememberSaveable { mutableStateOf("") }; var staff by rememberSaveable { mutableStateOf(false) }
    FormPage(t("New contact"), t("Add"), close, title.isNotBlank() && value.isNotBlank(), { model.act("POST", "resources") { put("kind", kind); put("title", title); put("value", value.trim()); put("staff", staff) } }) {
        val all = listOf("link" to "Link", "phone" to "Phone", "note" to "Information")
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) { all.forEachIndexed { i, (id, label) -> SegmentedButton(kind == id, { kind = id }, SegmentedButtonDefaults.itemShape(i, all.size)) { Text(t(label)) } } }
        Field(title, { title = it }, t("Facebook group, detective, shelter…"))
        Field(value, { value = it }, t("Link, number or text"), when (kind) { "link" -> KeyboardType.Uri; "phone" -> KeyboardType.Phone; else -> KeyboardType.Text }, if (kind == "note") 3 else 1)
        Toggle(t("Only visible to the team"), staff) { staff = it }
        if ((model.live?.settings?.place ?: 0) > 0) Hint(t("Everyone sees a phone number; links and information only those who may see the exact place."))
    }
}

fun JsonObjectBuilder.outline(corners: List<List<Double>>) { putJsonArray("polygon") { for (c in corners) addJsonArray { c.forEach { add(it) } } } }

/** Ground that others walked without the app, after its outline was drawn. */
@Composable fun GroundForm(live: Live, corners: List<List<Double>>, done: () -> Unit, close: () -> Unit) {
    val model = LocalModel.current
    var note by rememberSaveable { mutableStateOf("") }; var people by rememberSaveable { mutableIntStateOf(1) }; var at by rememberSaveable { mutableLongStateOf(System.currentTimeMillis()) }
    FormPage(t("Searched without the app"), t("Save"), close, note.isNotBlank() && corners.size > 2, {
        model.act("POST", "grounds") { outline(corners); put("note", note); put("people", people); put("late", maxOf(0, System.currentTimeMillis() - at)) }.also { if (it) done() }
    }) {
        Field(note, { note = it }, t("Who searched here?"), lines = 2, hint = t("Village seniors, volunteer firefighters…"))
        Stepper(t("How many?"), null, people) { people = it }
        WhenField(t("When"), at) { at = it }
        if (!live.staff) Hint(t("It counts as searched once the team has confirmed it."))
    }
}

@Composable fun TrackForm(close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current
    var mode by rememberSaveable { mutableStateOf(Mode.foot) }; var points by remember { mutableStateOf(emptyList<Fix>()) }; var file by remember { mutableStateOf<String?>(null) }
    val choose = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri != null) model.launch {
            withContext(Dispatchers.IO) {
                runCatching {
                    points = context.contentResolver.openInputStream(uri)!!.use(::gpx)
                    file = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
                }
            }
            if (points.size < 2) toast = t("There is no track with times in this file")
        }
    }
    FormPage(t("Add a recorded track"), t("Add"), close, points.size > 1, {
        model.act("POST", "tracks") { put("mode", mode.name); put("people", 1); putJsonArray("points") { for (p in points) addJsonObject { put("lat", p.lat); put("lng", p.lng); put("t", p.t) } } }
    }) {
        Text(t("From a handheld GPS, a sports watch or a dog collar. The ground it covered appears on the map."))
        ModePicker(mode) { mode = it }
        FilledTonalButton({ choose.launch(arrayOf("*/*")) }) { Icon(Icons.Default.Route, null); Spacer(Modifier.width(8.dp)); Text(file ?: t("Choose a GPX file")) }
    }
}

@Composable fun CloseForm(close: () -> Unit) {
    val model = LocalModel.current; var backup by rememberSaveable { mutableStateOf(true) }; var busy by remember { mutableStateOf(false) }
    var chosen by rememberSaveable { mutableStateOf<String?>(null) } // alive, dead or closed
    fun end(how: String) { busy = true; model.launch { if (act("POST", "status") { put("status", if (how == "alive") "found" else "closed"); put("backup", backup); if (how != "closed") put("outcome", how) }) close(); busy = false } }
    chosen?.let { s ->
        if (s == "dead") Confirm(t("Has the family been told in person?"), t("Everyone else only learns that the search has ended. Only the team sees the reason."), t("Yes, close the search"), danger = true, close = { chosen = null }) { end(s) }
        else Confirm(t("Close the search?"), t("Everyone will see: {what}", "what" to t(if (s == "alive") "Found" else "Closed")) + ". " + t("It ends for everyone at once, and everybody who helped is told."), t("Close the search"), danger = true, close = { chosen = null }) { end(s) }
    }
    Page(t("Close the search"), close) { padding ->
        Form(padding) {
            Text(t("GPS tracking stops for everyone, and the tracks are deleted from the live site. Only the anonymous coverage map remains."))
            val out = model.live?.searchers.orEmpty().sumOf { it.people }
            if (out > 0) Text(t("Still out there: {n}. Tell them first that it is over.", "n" to out), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium)
            // Closing deletes the tracks. Only an admin may do that without a backup, and only an admin can download it.
            if (model.live?.role == "admin") Toggle(t("Save everything first"), backup, t("Reports, photos, chat, tracks and the log in one file, as evidence. You can download it in the next step.")) { backup = it }
            else Hint(t("Everything is saved first. Only an admin can open the saved file or reopen the search."))
            Big(t("Found alive"), !busy) { chosen = "alive" }
            OutlinedButton({ chosen = "dead" }, Modifier.fillMaxWidth().heightIn(min = 56.dp), !busy) { Text(t("Not found alive"), style = MaterialTheme.typography.titleMedium) }
            OutlinedButton({ chosen = "closed" }, Modifier.fillMaxWidth().heightIn(min = 56.dp), !busy) { Text(t("Close without a reason"), style = MaterialTheme.typography.titleMedium) }
            Hint(t("“Found alive” thanks everybody who helped and shows what they did together. In the other two cases everyone reads the same: the search has ended."))
        }
    }
}

@Serializable private data class Archive(val id: String, val sha256: String, val t: Double, val size: Long, val checked: Boolean = false, val current: Boolean = false)
/** Backups of a closed search. Deleting is only offered once the saved file has been checked. */
@Composable fun Backups(close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val url = remember { "/api/cases/${model.caseId}" }
    var list by remember { mutableStateOf<List<Archive>?>(null) }; var busy by remember { mutableStateOf(false) }; var deleting by remember { mutableStateOf(false) }
    fun run(work: suspend () -> Unit) { busy = true; model.launch { attempt(work); busy = false } }
    LaunchedEffect(Unit) { run { list = model.get("$url/archives") } }
    val save = saver("application/zip")
    val choose = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri != null) run {
            val (size, id) = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)!!.use(::receipt) }
            if (list.orEmpty().none { it.id == id }) model.toast = t("This is not the complete backup. Download it again.")
            else list = decode(model.server.post("$url/archives/$id/check") { put("receipt", id); put("size", size) })
        }
    }
    val all = list.orEmpty(); val current = all.firstOrNull()?.current == true; val ready = current && all.all { it.checked }
    Page(t("Backup and deletion"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(bottom = 16.dp)) {
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (list?.isEmpty() == true) Text(t("There is no backup of this search yet."), Modifier.padding(16.dp))
            for (a in all) {
                Go(time(a.t), Icons.Default.Download, Formatter.formatFileSize(context, a.size) + if (a.checked) " · " + t("saved copy checked") else "") { save("$url/archives/${a.id}", "search-together.zip") }
                Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) { Hint(t("Fingerprint (SHA-256)")); SelectionContainer { Text(a.sha256, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) } }
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            if (all.isNotEmpty() && !current) Text(t("Something changed since the last backup."), Modifier.padding(16.dp), MaterialTheme.colorScheme.error)
            if (list != null && !current) Go(t("Make a backup"), Icons.Default.Archive) { if (!busy) run { list = decode(model.server.post("$url/archives")) } }
            if (all.isNotEmpty() && !ready) Go(t("Check the saved file"), Icons.Default.VerifiedUser) { choose.launch(arrayOf("application/zip", "application/octet-stream")) }
            if (ready) Go(t("Delete from the server"), Icons.Default.Delete, danger = true) { deleting = true }
            if (all.isNotEmpty()) Hint(t(if (ready) "The file contains personal data. Keep it safe, and only give it to the authorities." else "Download the backup and pick the saved file here. Once it is complete, the search can be deleted from the server."), Modifier.padding(16.dp))
        }
    }
    if (deleting) Confirm(t("Delete from the server"), t("Everything about this search disappears for everyone. For 30 days the site operator can still restore it, then only your saved file remains."), t("Delete for good"), true, { deleting = false }) {
        run { model.server.post(url, "DELETE"); close(); model.leave() }
    }
}

@Composable fun LayerForm(live: Live, desk: Desk, close: () -> Unit) {
    val model = LocalModel.current; val l = model.layers
    Page(t("Map layers"), close) { padding ->
        Form(padding) {
            Toggle(t("Satellite"), desk.satellite) { desk.satellite = it }
            HorizontalDivider()
            Toggle(t("Searched ground"), l.heat, t("Searched only means that somebody walked there. The missing person can still be there.")) { model.show(l.copy(heat = it)) }
            Toggle(t("Only the last 24 hours"), l.recent) { model.show(l.copy(recent = it)) }
            Toggle(t("Searchers"), l.people) { model.show(l.copy(people = it)) }
            Toggle(t("Reports"), l.pins) { model.show(l.copy(pins = it)) }
            Toggle(t("Areas"), l.jobs) { model.show(l.copy(jobs = it)) }
            Toggle(t("Distance circles"), l.rings) { model.show(l.copy(rings = it)) }
            if (live.staff) Toggle(t("Offers of help"), l.offers) { model.show(l.copy(offers = it)) }
            Toggle(t("Requests and who goes where"), l.needs, if (live.staff) t("The places where help is needed, and the lines to those who were asked or are on the way.") else null) { model.show(l.copy(needs = it)) }
        }
    }
}
