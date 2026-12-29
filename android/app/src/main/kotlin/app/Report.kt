package app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Looper
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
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
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import core.Fix
import core.Geo
import core.Live
import core.Message
import java.io.File
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.takeWhile
import kotlinx.coroutines.launch
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** What anybody can send: reports, messages and offers of help. */

/** Whoever shows it keeps the place, outside of the page: turning the phone builds the page again.
 *  `exact`: where the person stands matters, so somebody known just roughly is measured first. */
@Composable fun Place(live: Live?, start: LatLng, exact: Boolean = false, hint: String = "Drag the map to the exact place.", change: (LatLng) -> Unit) {
    val model = LocalModel.current; val me = model.position; var focus by remember { mutableStateOf<Focus?>(null) }
    val from = remember { start }
    // It stands in a form that scrolls. A finger that only wants to go on must not move the place, by kilometres and without a word.
    var moving by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { change(from); if (exact && !moving && model.place == null) model.measure()?.let { val p = LatLng(it.lat, it.lng); if (!moving) { focus = Focus(listOf(p)); change(p) } } }
    Box(Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(16.dp)), Alignment.Center) {
        MapPane(live, me, Modifier.fillMaxSize(), focus = focus, start = from, onCenter = { if (moving) change(it) })
        Icon(Icons.Default.LocationOn, null, Modifier.size(44.dp).offset(y = (-20).dp), tint = MaterialTheme.colorScheme.error)
        if (!moving) Box(Modifier.fillMaxSize().clickable(role = Role.Button) { moving = true }.padding(12.dp), Alignment.BottomCenter) { FilledTonalButton({ moving = true }) { Text(t("Change the place")) } }
    }
    if (moving || hint != "Drag the map to the exact place.") Hint(t(hint))
}
@Composable private fun here(live: Live) = LocalModel.current.position?.let { LatLng(it.lat, it.lng) } ?: LatLng(live.info.seen_lat, live.info.seen_lng)

private const val FINE = Manifest.permission.ACCESS_FINE_LOCATION
/** Where this phone is, for somebody who is not out searching: at once a place of the last two minutes, if there is one, then what GPS says. */
@SuppressLint("MissingPermission") // asked by the caller
private fun places(context: Context) = callbackFlow {
    val gps = context.getSystemService(LocationManager::class.java); val from = gps.getProviders(true)
    val hear = LocationListener { if (it.accuracy <= (if (it.provider == LocationManager.GPS_PROVIDER) 50 else 100)) trySend(LatLng(it.latitude, it.longitude)) }
    from.mapNotNull { gps.getLastKnownLocation(it) }.filter { System.currentTimeMillis() - it.time < 120_000 }.minByOrNull { it.accuracy }?.let(hear::onLocationChanged)
    if (LocationManager.GPS_PROVIDER in from) gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0f, hear, Looper.getMainLooper())
    awaitClose { gps.removeUpdates(hear) }
}

@SuppressLint("MissingPermission")
private fun lastPlace(context: Context): Fix? {
    if (context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
    val l = context.getSystemService(LocationManager::class.java).run { getProviders(true).mapNotNull { getLastKnownLocation(it) } }.maxByOrNull { it.time } ?: return null
    return Fix(l.latitude, l.longitude, l.accuracy.toDouble(), l.time)
}

/** Two ways to get a photo: from the gallery, and with the camera where there is one. */
@Composable fun photos(use: (ByteArray) -> Unit): Pair<() -> Unit, (() -> Unit)?> {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope(); val file = remember { File(context.cacheDir, "camera/photo.jpg") }
    fun take(uri: Uri) = scope.launch { val x = shrink(context, uri); file.delete(); if (x == null) model.toast = t("This picture can’t be opened") else use(x) }
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { it?.let(::take) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { if (it) take(Uri.fromFile(file)) }
    return Pair({ pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }, if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) null else { ->
        file.parentFile!!.mkdirs()
        runCatching { camera.launch(FileProvider.getUriForFile(context, context.packageName + ".files", file)) }
    })
}

private val reports = listOf(
    Triple("found", "I found them", Icons.Default.Favorite), Triple("sighting", "I saw them", Icons.Default.Visibility), Triple("clue", "I found something", Icons.Default.Search), Triple("danger", "Danger", Icons.Default.Warning),
)

val states = mapOf("alive" to "Alive", "dead" to "Not alive", "unsure" to "Not sure")

/** `live` is missing when the app was started again without signal, in the middle of a walk. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Report(live: Live?, fixed: String?, place: LatLng? = null, found: () -> Unit = {}, close: () -> Unit) {
    val model = LocalModel.current
    var type by rememberSaveable { mutableStateOf(fixed) }
    var text by rememberSaveable { mutableStateOf("") }; var staff by rememberSaveable { mutableStateOf(false) }; var tell by rememberSaveable { mutableStateOf(false) }; var state by rememberSaveable { mutableStateOf<String?>(null) }
    var photo by rememberPhoto(); var at by rememberSaveable { mutableStateOf(place) }; var busy by remember { mutableStateOf(false) }
    val (pick, camera) = photos { photo = it }
    // Help has to come to where this person is, not to where the missing person was last seen.
    val context = LocalContext.current; val urgent = fixed == "sos" || fixed == "found"; val seen = live?.info?.let { LatLng(it.seen_lat, it.seen_lng) } ?: LatLng(47.4979, 19.0402)
    var mine by rememberSaveable { mutableStateOf(model.position?.takeIf { System.currentTimeMillis() - it.t < 120_000 && it.acc <= 100 }?.let { LatLng(it.lat, it.lng) }) }; var rough by rememberSaveable { mutableStateOf<String?>(null) }
    var looking by remember { mutableStateOf(false) }; var tries by remember { mutableIntStateOf(0) }
    fun apart(a: LatLng?, b: LatLng?) = a != null && b != null && Geo.distance(a.latitude, a.longitude, b.latitude, b.longitude) > 5
    fun moved() = apart(at, mine ?: seen) // by hand
    val ask = rememberLauncherForActivityResult(RequestPermission()) { tries++ }
    LaunchedEffect(tries) {
        if (!urgent) return@LaunchedEffect
        // An old or a rough place is better than none, but whoever goes there must know.
        fun guess() {
            val last = model.position ?: lastPlace(context)
            if (mine == null && at.let { it == null || !apart(it, seen) } && last != null) { rough = t("Position: {time}, ±{acc} m", "time" to time(last.t.toDouble()), "acc" to last.acc.toInt()); at = null; mine = LatLng(last.lat, last.lng) }
        }
        if (context.checkSelfPermission(FINE) != PackageManager.PERMISSION_GRANTED) { guess(); return@LaunchedEffect }
        if (mine != null && rough == null) return@LaunchedEffect
        // The first fix can take minutes, so it goes on looking behind the guess. A good place is followed for a moment, then the map stays still.
        looking = true; var settling = true
        launch { delay(15_000); settling = false; looking = false; guess() }
        places(context).takeWhile { settling || mine == null || rough != null }.collect { if (!moved() && (mine == null || rough != null || apart(it, mine))) { at = null; mine = it; rough = null } }
    }

    Page(t(when (type) { "sos" -> "Are you in trouble?"; "found" -> "I found them"; else -> "What are you reporting?" }), close, bottom = { // always in sight: nobody in trouble should have to look for it
        val kind = type; val now = kind == "sos" || kind == "found"
        if (kind != null && (!now || model.known)) Box(Modifier.windowInsetsPadding(WindowInsets.navigationBars).padding(horizontal = 16.dp, vertical = 8.dp)) {
            Big(t("Send"), !busy && at != null && (!now || mine != null || moved()) && (kind !in listOf("sighting", "clue", "other") || text.isNotBlank() || photo != null), kind == "sos") {
                val place = at ?: return@Big
                busy = true
                model.launch {
                    send("pins", photo) { put("type", kind); put("lat", place.latitude); put("lng", place.longitude); put("text", listOfNotNull(text.ifBlank { null }, rough.takeIf { now && !moved() }).joinToString("\n")); if (kind == "found") { put("tell", tell && state == "alive"); state?.let { put("state", it) } } else if (staff) put("staff", true) }
                    close()
                }
            }
        }
    }) { padding ->
        val kind = type
        if (kind == null) Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(16.dp, 8.dp)) { Panel { for ((id, label, icon) in reports) Go(t(label), icon) { if (id == "found") found() else if (model.known) type = id else { close(); model.asking = Model.Ask.JOIN } } } }
        else Form(padding) {
            val now = kind == "sos" || kind == "found"
            if (now) { Emergency(); Hint(t(if (kind == "sos") "Call 112 first. If you also report it here, other searchers can see where you are." else "Call 112 first and stay with them. Only the organisers see the exact place.")) }
            if (now && !model.known) { Hint(t("Join with your name or anonymously to report.")); FilledTonalButton({ model.asking = Model.Ask.JOIN }, Modifier.fillMaxWidth().heightIn(min = 56.dp)) { Text(t("Join")) }; return@Form } // 112 is above, before any question
            if (!now) Place(live, at ?: here(live!!), true) { at = it }
            else {
                if (mine == null) Text(t(if (looking) "Looking for GPS signal…" else "No GPS signal. Show on the map where you are."), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium)
                if (mine == null && !looking) FilledTonalButton({ ask.launch(FINE) }) { Icon(Icons.Default.MyLocation, null); Spacer(Modifier.width(8.dp)); Text(t("Where am I?")) }
                if (!moved()) rough?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium) }
                key(mine) { Place(live, at ?: mine ?: seen) { at = it } }
            }
            if (kind == "found") {
                Text(t("How are they?"), style = MaterialTheme.typography.titleMedium)
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    states.entries.forEachIndexed { i, (id, label) -> SegmentedButton(state == id, { state = id }, SegmentedButtonDefaults.itemShape(i, states.size)) { Text(t(label)) } }
                }
                if (state == "dead") Text(t("Don’t touch anything and wait there for the police. Don’t write about it anywhere: the family must not learn it from a message."), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium)
                else if (state != "alive") Hint(t("Only the organisers learn this. No notification tells it."))
            }
            if (kind != "sos") FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton(pick) { Icon(if (photo == null) Icons.Default.Image else Icons.Default.Check, null); Spacer(Modifier.width(8.dp)); Text(t(if (photo == null) "Add a photo" else "Photo attached to the report")) }
                if (camera != null) FilledTonalButton(camera) { Icon(Icons.Default.PhotoCamera, null); Spacer(Modifier.width(8.dp)); Text(t("Camera")) }
            }
            Field(text, { text = it }, t(if (now) "What happened?" else when (kind) { "danger" -> "What should others watch out for?"; "clue" -> "What did you find?"; else -> "When, which way were they going, what were they wearing?" }), lines = 3, hint = if (kind == "sighting" || kind == "clue") t("A few words or a photo is enough.") else null)
            if (kind == "found" && state == "alive") Toggle(t("Tell everyone"), tell, t(if (tell) "Only if they are well. Searchers see that somebody was found, but not where." else "Only the organisers and the sender know about this.")) { tell = it }
            else if (!now) Toggle(t("Only visible to the team"), staff) { staff = it }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun ChatView(live: Live, modifier: Modifier, start: Boolean = false, look: (LatLng) -> Unit) {
    val model = LocalModel.current; var team by rememberSaveable { mutableStateOf(start) }
    if (!live.chats && !live.staff) return Box(modifier.fillMaxSize(), Alignment.Center) { Text(t("The team has to approve you first")) }
    val staff = live.staff && (team || !live.chats); val messages = live.messages.filter { it.staff == staff }
    Column(modifier.fillMaxSize()) {
        if (live.staff && live.chats) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
            SegmentedButton(!team, { team = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text(t("Everyone")) }
            SegmentedButton(team, { team = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text(t("Team")) }
        }
        live.rules?.pinned?.takeIf { !staff }?.let { PinnedMessage(it, live.staff, look) }
        val list = rememberLazyListState()
        LaunchedEffect(messages.size, staff) { list.animateScrollToItem(0) }
        LaunchedEffect(messages.lastOrNull()?.id) { messages.lastOrNull()?.let { model.saw(if (it.staff) "staff" else "chat", it.t) } }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp), list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
            items(messages.asReversed(), { it.id }) { Bubble(it, live, look) }
            if (messages.isEmpty()) item { Text(t(if (staff) "Only the team can see this" else "No messages yet"), Modifier.fillMaxWidth().padding(32.dp), textAlign = TextAlign.Center) }
        }
        var ended by remember { mutableIntStateOf(0) }; val until = remember(live.mutes, ended) { if (live.staff) null else live.muted(model.me?.id, { it.chat }) }
        LaunchedEffect(until) { if (until != null) { delay(maxOf(0L, until.toLong() - System.currentTimeMillis()) + 500); ended++ } }
        if (!live.staff && (live.rules?.team == true || until != null)) Silenced(live, until)
        else Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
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
            Say { x -> model.launch { send("messages") { put("text", x); if (staff) put("staff", true) } } }
        }
    }
}
@OptIn(ExperimentalFoundationApi::class)
@Composable private fun Bubble(m: Message, live: Live, look: (LatLng) -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val c = MaterialTheme.colorScheme; var menu by remember { mutableStateOf(false) }; var muting by remember { mutableStateOf(false) }
    val user = m.user_id; if (muting && user != null) MuteForm(live, user, m.author.orEmpty()) { muting = false }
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
                if (live.staff && !m.staff && live.rules?.pinned?.id != m.id) DropdownMenuItem({ Text(t("Pin")) }, { menu = false; model.launch { act("POST", "rules") { put("pinned", m.id) } } }, leadingIcon = { Icon(Icons.Default.PushPin, null) })
                if (live.staff && !m.staff && !m.mine && m.role == null && m.user_id != null) DropdownMenuItem({ Text(t("Mute")) }, { menu = false; muting = true }, leadingIcon = { Icon(Icons.AutoMirrored.Filled.VolumeOff, null) })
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
    var at by rememberSaveable { mutableStateOf<LatLng?>(null) }; var ready by rememberSaveable { mutableStateOf(old?.ready == true) }; var km by rememberSaveable { mutableIntStateOf(if (old?.ready == true) old.km ?: 0 else 25) }; val hear = switcher {}
    Page(t(if (old == null) "Offer something" else "Your offer of help"), close) { padding ->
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
            Place(live, at ?: old?.let { LatLng(it.base_lat ?: it.lat, it.base_lng ?: it.lng) } ?: here(live), hint = "Show roughly where you are or can help.") { at = it }
            Big(t("Send"), text.isNotBlank() && phone.isNotBlank() && at != null) { val p = at ?: return@Big; model.launch { send("offers") { put("text", text); put("phone", phone); put("lat", p.latitude); put("lng", p.longitude); put("ready", ready); if (ready && km > 0) put("km", km) }
                if (unsent == 0 && online) toast = t(if (ready) "Thank you! You will be asked when you are needed." else "Thank you! The team will contact you.")
                if (ready && canPush && !pushOn) hear() // a request has to be heard
                close()
            } }
        }
    }
}
