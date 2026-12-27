package app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import core.*
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Search() {
    val model = LocalModel.current; val live = model.live
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    var satellite by rememberSaveable { mutableStateOf(false) }
    var follow by remember { mutableIntStateOf(0) }
    var peek by remember { mutableIntStateOf(0) }
    val leave = { if (!model.solo && model.walk == null) model.leave() }
    BackHandler(!model.solo && model.walk == null, leave)
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(model.alerts) { if (model.alerts > 0) haptics.performHapticFeedback(HapticFeedbackType.LongPress) }

    if (live == null) Box(Modifier.fillMaxSize().safeDrawingPadding(), Alignment.Center) {
        if (model.online) CircularProgressIndicator() else Text(t("No internet connection"))
        Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), Modifier.align(Alignment.TopStart).padding(12.dp), leave)
    } else {
        val density = LocalDensity.current
        val state = rememberBottomSheetScaffoldState(); val scope = rememberCoroutineScope()
        val open = { to: String -> if (model.joined || to == "jobs") page = to else model.asking = Model.Ask.JOIN }
        BackHandler(state.bottomSheetState.currentValue == SheetValue.Expanded) { scope.launch { state.bottomSheetState.partialExpand() } }
        BottomSheetScaffold(
            scaffoldState = state,
            sheetPeekHeight = with(density) { peek.toDp() } + 40.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(),
            sheetContent = {
                Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
                    Panel(live, Modifier.onSizeChanged { peek = it.height }, open)
                    Details(live, open)
                }
            },
        ) {
            Box(Modifier.fillMaxSize()) {
                MapPane(live, model.position, Modifier.fillMaxSize(), picture(live.info.photo), satellite, follow, page == "jobs" || model.walk != null, peek + with(density) { 72.dp.roundToPx() })
                Row(Modifier.fillMaxWidth().safeDrawingPadding().padding(12.dp)) {
                    if (!model.solo && model.walk == null) Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), onClick = leave)
                    Spacer(Modifier.weight(1f))
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Round(if (satellite) Icons.Default.Map else Icons.Default.Satellite, t(if (satellite) "Map" else "Satellite")) { satellite = !satellite }
                        if (model.position != null) Round(Icons.Default.MyLocation, t("On map")) { follow++ }
                    }
                }
            }
        }
        val close = { page = null }
        when (page) {
            "start" -> Start(close)
            "report" -> Report(live, null, close)
            "sos", "found" -> Report(live, page, close)
            "chat" -> Chat(live, close)
            "jobs" -> Jobs(live, close)
            "offer" -> Offer(live, close)
        }
    }
}

@Composable private fun Round(icon: ImageVector, label: String, modifier: Modifier = Modifier, onClick: () -> Unit) =
    SmallFloatingActionButton(onClick, modifier.size(48.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh, contentColor = MaterialTheme.colorScheme.onSurface) { Icon(icon, label) }

/** The part of the sheet that is always visible. */
@Composable private fun Panel(live: Live, modifier: Modifier, open: (String) -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current
    val active = live.info.status == "active"
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp), Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Face(live.info.photo, 52.dp)
            Column {
                Text(live.info.name, style = MaterialTheme.typography.titleLarge)
                Text(if (active) t("{n} searching now", "n" to live.stats.live) else t("Closed"), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        model.gpsProblem?.let {
            Card(colors = CardDefaults.cardColors(MaterialTheme.colorScheme.errorContainer)) {
                Column(Modifier.padding(12.dp)) {
                    Text(it)
                    TextButton({ context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }) { Text(t("Open Settings")) }
                }
            }
        }
        val walk = model.walk
        if (walk != null) Recording(walk)
        else if (active) {
            val ground = live.can.ground || !model.joined
            Button({ if (ground) open("start") else model.launch { askToJoin() } }, Modifier.fillMaxWidth().heightIn(min = 56.dp)) { Text(t(if (ground) "Start searching" else "Ask to join"), style = MaterialTheme.typography.titleMedium) }
        }
        if (active) Row(Modifier.fillMaxWidth()) {
            val c = MaterialTheme.colorScheme
            Action(Icons.Default.AddLocationAlt, t("Report"), c.secondaryContainer, c.onSecondaryContainer) { open("report") }
            Action(Icons.AutoMirrored.Filled.Chat, t("Chat"), c.secondaryContainer, c.onSecondaryContainer) { open("chat") }
            Action(Icons.Default.Favorite, t("Found"), c.tertiaryContainer, c.onTertiaryContainer) { open("found") }
            Action(Icons.Default.Sos, t("Help"), c.error, c.onError) { open("sos") }
        }
        val note = when {
            !model.online -> t(if (walk == null) "No internet connection" else "No signal, your phone is recording")
            walk == null && model.waiting + model.unsent > 0 -> t("Waiting to be sent: {n}", "n" to model.waiting + model.unsent)
            else -> null
        }
        if (note != null) Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
@Composable private fun RowScope.Action(icon: ImageVector, label: String, back: Color, front: Color, onClick: () -> Unit) =
    Column(Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Surface(Modifier.size(56.dp), RoundedCornerShape(16.dp), back, front) { Box(contentAlignment = Alignment.Center) { Icon(icon, null) } }
        Text(label, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center)
    }

@Composable private fun Recording(walk: Walk) {
    val model = LocalModel.current
    val seconds by produceState(0L, walk.once) { while (true) { value = max(0, (System.currentTimeMillis() - walk.started) / 1000); delay(1000) } }
    var asking by rememberSaveable { mutableStateOf(false) }
    val small = MaterialTheme.typography.bodySmall; val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(verticalAlignment = Alignment.CenterVertically) {
        val clock = if (seconds >= 3600) "%d:%02d:%02d".format(seconds / 3600, seconds / 60 % 60, seconds % 60) else "%d:%02d".format(seconds / 60, seconds % 60)
        for ((value, label) in listOf(clock to t("time"), km(model.meters) to t("searched")))
            Column(Modifier.padding(end = 24.dp)) { Text(value, style = MaterialTheme.typography.headlineMedium); Text(label, style = small, color = quiet) }
        Spacer(Modifier.weight(1f))
        Button({ asking = true }, Modifier.heightIn(min = 56.dp), colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError)) { Text(t("Finish"), style = MaterialTheme.typography.titleMedium) }
    }
    if (model.gpsProblem == null) Text(t(if (model.position == null) "Looking for GPS signal…" else "Your walk is recorded even when the screen is off."), style = small, color = quiet)
    if (model.gap > 1) Text(t("Recording was interrupted for {n} min. That part is not on the map.", "n" to model.gap), style = small, color = MaterialTheme.colorScheme.error)
    if (asking) AlertDialog({ asking = false }, title = { Text(t("Finish searching?")) }, text = { Text(t("Your location disappears from the map, the covered strip stays.")) },
        confirmButton = { TextButton({ asking = false; model.launch { finish() } }) { Text(t("Finish")) } }, dismissButton = { TextButton({ asking = false }) { Text(t("Cancel")) } })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Start(close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current
    var mode by rememberSaveable { mutableStateOf(Mode.foot) }; var people by rememberSaveable { mutableIntStateOf(1) }
    val permission = rememberLauncherForActivityResult(RequestMultiplePermissions()) {
        fun has(p: String) = context.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
        when {
            has(Manifest.permission.ACCESS_FINE_LOCATION) -> { val m = mode; val n = people; model.launch { start(m, n) } }
            has(Manifest.permission.ACCESS_COARSE_LOCATION) -> model.gpsProblem = t("Precise location is off, so covered ground can’t be recorded. Turn it on in Settings.")
            else -> model.gpsProblem = t("Location access is blocked. Allow it in Settings.")
        }
        close()
    }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
            Text(t("Start searching"), style = MaterialTheme.typography.headlineSmall)
            for (m in Mode.entries) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(m == mode, role = Role.RadioButton) { mode = m }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                RadioButton(m == mode, null)
                Icon(when (m) { Mode.foot -> Icons.AutoMirrored.Filled.DirectionsWalk; Mode.dog -> Icons.Default.Pets; Mode.bike -> Icons.AutoMirrored.Filled.DirectionsBike; Mode.car -> Icons.Default.DirectionsCar }, null)
                Text(t(m.label), style = MaterialTheme.typography.bodyLarge)
            }
            HorizontalDivider()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text(t("How many of you are there?"), style = MaterialTheme.typography.bodyLarge); Text(t("One phone is enough for a group."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                FilledTonalIconButton({ people-- }, enabled = people > 1) { Icon(Icons.Default.Remove, t("Fewer")) }
                Text("$people", Modifier.widthIn(min = 40.dp), style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                FilledTonalIconButton({ people++ }, enabled = people < 500) { Icon(Icons.Default.Add, t("More")) }
            }
            Text(t("Your position is recorded only while you are searching, also with the screen off. Others see on the map where you have looked."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Button({
                val list = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                if (Build.VERSION.SDK_INT >= 33) list += Manifest.permission.POST_NOTIFICATIONS
                permission.launch(list.toTypedArray())
            }, Modifier.fillMaxWidth().heightIn(min = 56.dp)) { Text(t("Start searching"), style = MaterialTheme.typography.titleMedium) }
        }
    }
}

@Composable private fun Place(live: Live, change: (LatLng) -> Unit) {
    val me = LocalModel.current.position
    LaunchedEffect(Unit) { change(if (me != null) LatLng(me.lat, me.lng) else LatLng(live.info.seen_lat, live.info.seen_lng)) }
    Box(Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(16.dp)), Alignment.Center) {
        MapPane(live, me, Modifier.fillMaxSize(), onCenter = change)
        Icon(Icons.Default.LocationOn, null, Modifier.size(44.dp).offset(y = (-20).dp), tint = MaterialTheme.colorScheme.error)
    }
    Text(t("Drag the map to the exact place."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

private val kinds = listOf(
    Triple("sighting", "I saw them", Icons.Default.Visibility), Triple("clue", "Clue, object", Icons.Default.Search), Triple("danger", "Danger", Icons.Default.Warning),
    Triple("camera", "Camera", Icons.Default.Videocam), Triple("building", "Checked building", Icons.Default.Home), Triple("other", "Other", Icons.Default.Info),
)

@Composable private fun Report(live: Live, fixed: String?, close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope()
    var type by rememberSaveable { mutableStateOf(fixed) }
    var text by rememberSaveable { mutableStateOf("") }; var staff by rememberSaveable { mutableStateOf(false) }; var tell by rememberSaveable { mutableStateOf(false) }
    var photo by rememberSaveable { mutableStateOf<ByteArray?>(null) }; var at by remember { mutableStateOf<LatLng?>(null) }; var busy by remember { mutableStateOf(false) }
    val file = remember { File(context.cacheDir, "camera/photo.jpg") }
    fun use(uri: Uri) = scope.launch {
        photo = withContext(Dispatchers.IO) { runCatching { shrink(ImageDecoder.createSource(context.contentResolver, uri)) }.getOrNull().also { file.delete() } }
        if (photo == null) model.toast = t("Server error")
    }
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { it?.let(::use) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { if (it) use(Uri.fromFile(file)) }

    Page(t(when (type) { "sos" -> "Are you in trouble?"; "found" -> "I found them"; else -> "What are you reporting?" }), close) { padding ->
        val kind = type
        if (kind == null) Column(Modifier.padding(padding)) { for ((id, label, icon) in kinds) Item({ Text(t(label)) }, Modifier.clickable { type = id }, leadingContent = { Icon(icon, null) }) }
        else Form(padding) {
            if (kind == "sos" || kind == "found") Emergency()
            Place(live) { at = it }
            Field(text, { text = it }, t("When, which way were they going, what were they wearing?"), lines = 3)
            if (kind != "sos") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton({ pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }) { Icon(if (photo == null) Icons.Default.Image else Icons.Default.Check, null); Spacer(Modifier.width(8.dp)); Text(t(if (photo == null) "Add a photo" else "Photo attached to the report")) }
                if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) FilledTonalButton({
                    file.parentFile!!.mkdirs()
                    runCatching { camera.launch(FileProvider.getUriForFile(context, context.packageName + ".files", file)) }
                }) { Icon(Icons.Default.PhotoCamera, null); Spacer(Modifier.width(8.dp)); Text(t("Camera")) }
            }
            if (kind == "found") { Toggle(t("Tell everyone"), tell) { tell = it }; if (!tell) Text(t("Only the organisers and the sender know about this."), style = MaterialTheme.typography.bodySmall) }
            else if (kind != "sos") Toggle(t("Only visible to the team"), staff) { staff = it }
            Button({
                val place = at ?: return@Button
                busy = true
                model.launch {
                    send("pins", photo) { put("type", kind); put("lat", place.latitude); put("lng", place.longitude); put("text", text); if (kind == "found") put("tell", tell) else if (staff) put("staff", true) }
                    close()
                }
            }, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !busy && at != null && (kind !in listOf("sighting", "clue", "other") || text.isNotBlank()),
                colors = if (kind == "sos") ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()) { Text(t("Send"), style = MaterialTheme.typography.titleMedium) }
        }
    }
}

/** Decoding and compressing it again leaves out the metadata, which can contain the place where the picture was taken. */
private fun shrink(source: ImageDecoder.Source): ByteArray {
    val image = ImageDecoder.decodeBitmap(source) { d, info, _ ->
        val k = 1600.0 / max(info.size.width, info.size.height)
        if (k < 1) d.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    return ByteArrayOutputStream().also { image.compress(Bitmap.CompressFormat.JPEG, 82, it) }.toByteArray()
}

private val pinNames = mapOf("sighting" to "Sighting", "clue" to "Clue, object", "camera" to "Camera", "building" to "Checked building", "danger" to "Danger", "meeting" to "Meeting point", "other" to "Other", "sos" to "Needs help", "found" to "Found?")
private val pinStates = mapOf("open" to "To be checked", "verified" to "Confirmed", "rejected" to "Ruled out", "done" to "Settled")

@Composable private fun Details(live: Live, open: (String) -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val c = live.info
    fun go(i: Intent) { runCatching { context.startActivity(i) } }
    Column(Modifier.padding(bottom = 16.dp)) {
        HorizontalDivider()
        if (!c.notice.isNullOrEmpty()) Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(MaterialTheme.colorScheme.primaryContainer)) {
            Row(Modifier.padding(16.dp), Arrangement.spacedBy(16.dp)) { Icon(Icons.Default.Campaign, null); Text(c.notice!!, style = MaterialTheme.typography.titleMedium) }
        }
        val rows = listOf("Last seen" to listOf(time(c.seen_at), c.seen_place).filter { it.isNotEmpty() }.joinToString("\n"), "Clothing" to c.clothing, "Health" to c.health, "Description" to c.description, "Police case number" to c.police_ref)
        for ((label, value) in rows) if (value.isNotEmpty()) Item({ Text(value) }, overlineContent = { Text(t(label)) })
        Emergency(Modifier.padding(16.dp))
        for (r in live.resources) {
            val uri = Uri.parse(r.value)
            when {
                r.kind == "phone" -> Item({ Text(r.title) }, Modifier.clickable { go(dial(r.value)) }, supportingContent = { Text(r.value) }, leadingContent = { Icon(Icons.Default.Call, null) })
                uri.scheme == "https" || uri.scheme == "http" -> Item({ Text(r.title) }, Modifier.clickable { go(Intent(Intent.ACTION_VIEW, uri)) }, leadingContent = { Icon(Icons.Default.Link, null) })
                else -> Item({ Text(r.value) }, overlineContent = { Text(r.title) })
            }
        }
        if (c.status == "active") {
            Item({ Text(t("Tasks")) }, Modifier.clickable { open("jobs") }, leadingContent = { Icon(Icons.Default.Checklist, null) })
            Item({ Text(t("Offer other help")) }, Modifier.clickable { open("offer") }, leadingContent = { Icon(Icons.Default.VolunteerActivism, null) })
        }
        if (live.can.reports || live.pins.any { it.mine }) {
            Text(t("Reports"), Modifier.padding(16.dp), style = MaterialTheme.typography.titleMedium)
            if (live.pins.isEmpty()) Text(t("No reports yet"), Modifier.padding(horizontal = 16.dp))
            for (p in live.pins) Item(
                { Text(t(pinNames[p.type] ?: "Other")) },
                supportingContent = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!p.text.isNullOrEmpty()) Text(p.text!!, color = MaterialTheme.colorScheme.onSurface)
                        Photo(p.photo)
                        Text(time(p.t) + (p.author?.let { " · " + who(it) } ?: ""))
                        if (p.type == "sos" && p.mine && p.status == "open") FilledTonalButton({ model.launch { change("pins", p.id, "done") } }) { Text(t("Done")) }
                    }
                },
                trailingContent = { pinStates[p.status]?.let { Text(t(it)) } },
            )
        }
    }
}
@Composable private fun Photo(name: String?) { picture(name)?.let { Image(it.asImageBitmap(), null, Modifier.heightIn(max = 240.dp).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Fit) } }

@Composable private fun Jobs(live: Live, close: () -> Unit) {
    val model = LocalModel.current
    Page(t("Tasks"), close) { padding ->
        LazyColumn(Modifier.fillMaxSize(), contentPadding = padding) {
            val all = live.areas.map { "areas" to it } + live.tasks.map { "tasks" to it }
            if (all.isEmpty()) item { Item({ Text(t("No tasks")) }, supportingContent = { Text(t("When the team posts one, you can take it on here.")) }) }
            items(all, { it.second.id }) { (kind, j) ->
                fun set(status: String) = model.launch { change(kind, j.id, status) }
                Item({ Text(j.name ?: j.text.orEmpty()) }, leadingContent = { Icon(if (kind == "areas") Icons.Default.Map else Icons.Default.TaskAlt, null) }, supportingContent = {
                    if (j.status == "done") Text(t("Done"))
                    else if (j.mine) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Button({ set("done") }) { Text(t("Done")) }; OutlinedButton({ set("open") }) { Text(t("Give back")) } }
                    else if (j.status == "taken") Text(t("Taken") + " " + who(j.who))
                    else FilledTonalButton({ if (model.joined) set("taken") else model.asking = Model.Ask.JOIN }) { Text(t("I’ll take it")) }
                })
            }
        }
    }
}

@Composable private fun Chat(live: Live, close: () -> Unit) {
    val model = LocalModel.current; var text by rememberSaveable { mutableStateOf("") }
    if (!live.can.chat) return Page(t("Chat"), close) { Box(Modifier.fillMaxSize().padding(it), Alignment.Center) { Text(t("The team has to approve you first")) } }
    Page(t("Chat"), close, bottom = {
        Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                OutlinedTextField(text, { text = it }, Modifier.weight(1f), placeholder = { Text(t("Message")) }, maxLines = 5, shape = RoundedCornerShape(28.dp))
                FilledIconButton({ val x = text; text = ""; model.launch { send("messages") { put("text", x) } } }, Modifier.size(48.dp), enabled = text.isNotBlank()) { Icon(Icons.AutoMirrored.Filled.Send, t("Send")) }
            }
        }
    }) { padding ->
        val list = rememberLazyListState()
        LaunchedEffect(live.messages.size) { list.animateScrollToItem(0) }
        LazyColumn(Modifier.fillMaxSize().padding(padding).padding(horizontal = 12.dp), list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
            items(live.messages.asReversed(), { it.id }) { m ->
                val c = MaterialTheme.colorScheme
                Box(Modifier.fillMaxWidth(), if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
                    Surface(Modifier.widthIn(max = 320.dp), RoundedCornerShape(20.dp), if (m.mine) c.primaryContainer else c.surfaceContainerHigh) {
                        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(2.dp)) {
                            if (!m.mine) Text(who(m.author), style = MaterialTheme.typography.labelLarge, color = if (m.role == null) c.onSurfaceVariant else c.primary)
                            Photo(m.photo)
                            if (m.text.isNotEmpty()) Text(m.text)
                            Text(time(m.t), style = MaterialTheme.typography.labelSmall, color = c.onSurfaceVariant)
                        }
                    }
                }
            }
            if (live.messages.isEmpty()) item { Text(t("No messages yet"), Modifier.fillMaxWidth().padding(32.dp), textAlign = TextAlign.Center) }
        }
    }
}

@Composable private fun Offer(live: Live, close: () -> Unit) {
    val model = LocalModel.current; var text by rememberSaveable { mutableStateOf("") }; var phone by rememberSaveable { mutableStateOf(model.me?.phone.orEmpty()) }
    var at by remember { mutableStateOf<LatLng?>(null) }
    Page(t("Offer other help"), close) { padding ->
        Form(padding) {
            Field(text, { text = it }, t("Dog, boat, transport, camera footage, anything"), lines = 2)
            Field(phone, { phone = it }, t("Phone number"), KeyboardType.Phone, hint = t("Only the team sees it, so they can call you. Deleted when the search ends."))
            Place(live) { at = it }
            Button({ val p = at ?: return@Button; model.launch { send("offers") { put("text", text); put("phone", phone); put("lat", p.latitude); put("lng", p.longitude) }; close() } },
                Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = text.isNotBlank() && phone.isNotBlank() && at != null) { Text(t("Send")) }
        }
    }
}
