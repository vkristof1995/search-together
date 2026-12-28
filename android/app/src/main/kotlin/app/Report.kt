package app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import core.Live
import core.Message
import java.io.File
import kotlinx.coroutines.launch
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** What anybody can send: reports, messages and offers of help. */

/** `exact`: where the person stands matters, so somebody known just roughly is measured first. */
@Composable fun Place(live: Live?, start: LatLng, exact: Boolean = false, hint: String = "Drag the map to the exact place.", change: (LatLng) -> Unit) {
    val model = LocalModel.current; val me = model.position; var focus by remember { mutableStateOf<Focus?>(null) }
    LaunchedEffect(Unit) { change(start); if (exact && model.place == null) model.measure()?.let { focus = Focus(listOf(LatLng(it.lat, it.lng))) } }
    Box(Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(16.dp)), Alignment.Center) {
        MapPane(live, me, Modifier.fillMaxSize(), focus = focus, start = start, onCenter = change)
        Icon(Icons.Default.LocationOn, null, Modifier.size(44.dp).offset(y = (-20).dp), tint = MaterialTheme.colorScheme.error)
    }
    Hint(t(hint))
}
@Composable private fun here(live: Live) = LocalModel.current.position?.let { LatLng(it.lat, it.lng) } ?: LatLng(live.info.seen_lat, live.info.seen_lng)

/** Two ways to get a photo: from the gallery, and with the camera where there is one. */
@Composable private fun photos(use: (ByteArray) -> Unit): Pair<() -> Unit, (() -> Unit)?> {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope(); val file = remember { File(context.cacheDir, "camera/photo.jpg") }
    fun take(uri: Uri) = scope.launch { val x = shrink(context, uri); file.delete(); if (x == null) model.toast = t("Server error") else use(x) }
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { it?.let(::take) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { if (it) take(Uri.fromFile(file)) }
    return Pair({ pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }, if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) null else { ->
        file.parentFile!!.mkdirs()
        runCatching { camera.launch(FileProvider.getUriForFile(context, context.packageName + ".files", file)) }
    })
}

private val reports = listOf(
    Triple("sighting", "I saw them", Icons.Default.Visibility), Triple("clue", "Clue, object", Icons.Default.Search), Triple("danger", "Danger", Icons.Default.Warning),
    Triple("camera", "Camera", Icons.Default.Videocam), Triple("building", "Checked building", Icons.Default.Home), Triple("meeting", "Meeting point", Icons.Default.Flag), Triple("other", "Other", Icons.Default.Info),
)

@Composable fun Report(live: Live, fixed: String?, close: () -> Unit) {
    val model = LocalModel.current
    var type by rememberSaveable { mutableStateOf(fixed) }
    var text by rememberSaveable { mutableStateOf("") }; var staff by rememberSaveable { mutableStateOf(false) }; var tell by rememberSaveable { mutableStateOf(false) }
    var photo by rememberSaveable { mutableStateOf<ByteArray?>(null) }; var at by remember { mutableStateOf<LatLng?>(null) }; var busy by remember { mutableStateOf(false) }
    val (pick, camera) = photos { photo = it }

    Page(t(when (type) { "sos" -> "Are you in trouble?"; "found" -> "I found them"; else -> "What are you reporting?" }), close) { padding ->
        val kind = type
        if (kind == null) Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(16.dp, 8.dp)) { Panel { for ((id, label, icon) in reports) Go(t(label), icon) { type = id } } }
        else Form(padding) {
            if (kind == "sos" || kind == "found") Emergency()
            Place(live, here(live), true) { at = it }
            Field(text, { text = it }, t("When, which way were they going, what were they wearing?"), lines = 3)
            if (kind != "sos") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton(pick) { Icon(if (photo == null) Icons.Default.Image else Icons.Default.Check, null); Spacer(Modifier.width(8.dp)); Text(t(if (photo == null) "Add a photo" else "Photo attached to the report")) }
                if (camera != null) FilledTonalButton(camera) { Icon(Icons.Default.PhotoCamera, null); Spacer(Modifier.width(8.dp)); Text(t("Camera")) }
            }
            if (kind == "found") Toggle(t("Tell everyone"), tell, if (tell) null else t("Only the organisers and the sender know about this.")) { tell = it }
            else if (kind != "sos") Toggle(t("Only visible to the team"), staff) { staff = it }
            Big(t("Send"), !busy && at != null && (kind !in listOf("sighting", "clue", "other") || text.isNotBlank()), kind == "sos") {
                val place = at ?: return@Big
                busy = true
                model.launch {
                    send("pins", photo) { put("type", kind); put("lat", place.latitude); put("lng", place.longitude); put("text", text); if (kind == "found") put("tell", tell) else if (staff) put("staff", true) }
                    close()
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ChatView(live: Live, modifier: Modifier, look: (LatLng) -> Unit) {
    val model = LocalModel.current; var text by rememberSaveable { mutableStateOf("") }; var team by rememberSaveable { mutableStateOf(false) }
    if (!live.can.chat) return Box(modifier.fillMaxSize(), Alignment.Center) { Text(t("The team has to approve you first")) }
    val staff = team && live.staff; val messages = live.messages.filter { it.staff == staff }
    Column(modifier.fillMaxSize()) {
        if (live.staff) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
            SegmentedButton(!team, { team = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text(t("Everyone")) }
            SegmentedButton(team, { team = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text(t("Team")) }
        }
        val list = rememberLazyListState()
        LaunchedEffect(messages.size, staff) { list.animateScrollToItem(0) }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp), list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
            items(messages.asReversed(), { it.id }) { Bubble(it, live, look) }
            if (messages.isEmpty()) item { Text(t(if (staff) "Only the team can see this" else "No messages yet"), Modifier.fillMaxWidth().padding(32.dp), textAlign = TextAlign.Center) }
        }
        Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Box {
                var menu by remember { mutableStateOf(false) }
                val (pick, camera) = photos { x -> model.launch { send("messages", x) { if (staff) put("staff", true) } } }
                IconButton({ menu = true }) { Icon(Icons.Default.Add, t("Add")) }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text(t("Add a photo")) }, { menu = false; pick() }, leadingIcon = { Icon(Icons.Default.Image, null) })
                    if (camera != null) DropdownMenuItem({ Text(t("Camera")) }, { menu = false; camera() }, leadingIcon = { Icon(Icons.Default.PhotoCamera, null) })
                    // the position is only known while the person is searching
                    model.place?.let { p -> DropdownMenuItem({ Text(t("Send my location")) }, { menu = false; model.launch { send("messages") { put("lat", p.lat); put("lng", p.lng); if (staff) put("staff", true) } } }, leadingIcon = { Icon(Icons.Default.LocationOn, null) }) }
                }
            }
            OutlinedTextField(text, { text = it }, Modifier.weight(1f), placeholder = { Text(t("Message")) }, maxLines = 5, shape = RoundedCornerShape(28.dp))
            FilledIconButton({ val x = text; text = ""; model.launch { send("messages") { put("text", x); if (staff) put("staff", true) } } }, Modifier.size(48.dp), enabled = text.isNotBlank()) { Icon(Icons.AutoMirrored.Filled.Send, t("Send")) }
        }
    }
}
@OptIn(ExperimentalFoundationApi::class)
@Composable private fun Bubble(m: Message, live: Live, look: (LatLng) -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val c = MaterialTheme.colorScheme; var menu by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth(), if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Surface(Modifier.widthIn(max = 320.dp).clip(RoundedCornerShape(20.dp)).combinedClickable(onLongClickLabel = t("Copy text"), onLongClick = { menu = true }) {}, color = if (m.mine) c.primaryContainer else c.surfaceContainerHigh) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(2.dp)) {
                if (!m.mine) Text(who(m.author), style = MaterialTheme.typography.labelLarge, color = if (m.role == null) c.onSurfaceVariant else c.primary)
                Photo(m.photo)
                if (m.text.isNotEmpty()) Text(m.text)
                val lat = m.lat; val lng = m.lng
                if (lat != null && lng != null) FilledTonalButton({ look(LatLng(lat, lng)) }) { Icon(Icons.Default.LocationOn, null); Spacer(Modifier.width(8.dp)); Text(t("I am here")) }
                Text(time(m.t), style = MaterialTheme.typography.labelSmall, color = c.onSurfaceVariant)
            }
            DropdownMenu(menu, { menu = false }) {
                if (m.text.isNotEmpty()) DropdownMenuItem({ Text(t("Copy text")) }, { menu = false; copy(context, m.text) }, leadingIcon = { Icon(Icons.Default.ContentCopy, null) })
                if (m.mine || live.staff) DropdownMenuItem({ Text(t("Delete message")) }, { menu = false; model.launch { act("DELETE", "messages/${m.id}") } }, leadingIcon = { Icon(Icons.Default.Delete, null) })
            }
        }
    }
}
fun copy(context: Context, text: String) = context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(null, text))
@Composable fun CopyLink(url: String) { val model = LocalModel.current; val context = LocalContext.current; Go(t("Copy link"), Icons.Default.ContentCopy) { copy(context, url); model.toast = t("Link copied") } }

@Composable fun Offer(live: Live, close: () -> Unit) {
    val model = LocalModel.current; val old = live.offers.firstOrNull { it.mine }
    var text by rememberSaveable { mutableStateOf(old?.text.orEmpty()) }; var phone by rememberSaveable { mutableStateOf(old?.phone ?: model.me?.phone.orEmpty()) }
    var at by remember { mutableStateOf<LatLng?>(null) }; var ready by rememberSaveable { mutableStateOf(old?.ready == true) }; var km by rememberSaveable { mutableIntStateOf(if (old?.ready == true) old.km ?: 0 else 25) }; val hear = switcher {}
    Page(t(if (old == null) "I can help" else "Your offer of help"), close) { padding ->
        Form(padding) {
            Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                for ((w) in kinds)
                    SuggestionChip({ if (t(w) !in text) text = listOf(text, t(w)).filter { it.isNotEmpty() }.joinToString(", ") }, { Text(t(w)) })
            }
            Field(text, { text = it }, t("Dog, boat, transport, camera footage, anything"), lines = 2)
            Field(phone, { phone = it }, t("Phone number"), KeyboardType.Phone, hint = t("Only the team sees it, so they can call you. Deleted when the search ends."))
            Toggle(t("The team may send me where I am needed"), ready, t(AVAILABLE)) { ready = it }
            if (ready) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { // 0: anywhere
                Text(t("How far can you go?"), style = MaterialTheme.typography.bodyLarge)
                Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) { for (n in listOf(5, 10, 25, 50, 100, 0)) FilterChip(km == n, { km = n }, { Text(if (n == 0) t("Anywhere") else "$n km") }) }
            }
            Place(live, old?.let { LatLng(it.base_lat ?: it.lat, it.base_lng ?: it.lng) } ?: here(live), hint = "Show roughly where you are or can help.") { at = it }
            Big(t("Send"), text.isNotBlank() && phone.isNotBlank() && at != null) { val p = at ?: return@Big; model.launch { send("offers") { put("text", text); put("phone", phone); put("lat", p.latitude); put("lng", p.longitude); put("ready", ready); if (ready && km > 0) put("km", km) }
                if (unsent == 0 && online) toast = t(if (ready) "Thank you! You will be asked when you are needed." else "Thank you! The team will contact you.")
                if (ready && canPush && !pushOn) hear() // a request has to be heard
                close()
            } }
        }
    }
}
