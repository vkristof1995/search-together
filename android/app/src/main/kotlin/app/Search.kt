package app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.compose.foundation.horizontalScroll
import core.*
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

enum class Tab(val title: String) { DETAILS("Details"), REPORTS("Reports"), JOBS("Tasks"), PEOPLE("Helpers") }

/** What is open on the search screen. The same for every layout, so nothing is lost when a phone is unfolded. */
class Desk(page: MutableState<String?>, draft: MutableState<Outline?>, walked: MutableState<Boolean>, private val model: Model) {
    var page by page
    val briefs get() = model.briefs
    var tab by mutableStateOf(Tab.DETAILS)
    /** The report shown in place of the lists. */
    var pin by mutableStateOf<String?>(null)
    /** The reports that are selected, while several can be. */
    var picked by mutableStateOf<Set<String>?>(null)
    var satellite by mutableStateOf(false)
    var follow by mutableIntStateOf(0)
    var chat by mutableStateOf(false)
    var focus by mutableStateOf<Focus?>(null)
    /** The outline being marked: a new area, or with `walked` ground that was searched without the app. */
    var draft by draft
    /** Only whether there is one: the outline itself changes with every move of the finger. */
    val drawing by derivedStateOf { this.draft != null }
    var walked by walked
    /** The outline is ground that wrongly counts as searched. */
    var clearing by mutableStateOf(false)
    /** The outline is what the map and the lists are narrowed to. */
    var filtering by mutableStateOf(false)
    /** Whose walks are listed; null: everybody's. */
    var walker by mutableStateOf<String?>(null)
    var query by mutableStateOf("")
    /** The long lists that are shown whole. */
    var whole by mutableStateOf(emptySet<String>())
    /** The offer of help and the need that are open, what the crosshair is for, and what is needed where. */
    var help by mutableStateOf<String?>(null)
    var need by mutableStateOf<String?>(null)
    /** The area that was tapped on the map. */
    var area by mutableStateOf<String?>(null)
    var zone by mutableStateOf<String?>(null)
    /** The private conversation that is open. */
    var talk by mutableStateOf<String?>(null)
    var aiming by mutableStateOf<Aiming?>(null)
    val aim = Aim()
    var order by mutableStateOf<Sending?>(null)
    /** A place that was held on the map, while its menu is open. */
    var here by mutableStateOf<LatLng?>(null)
    /** Where the report that is open belongs, if a place was chosen first. */
    var place by mutableStateOf<LatLng?>(null)
    /** The outline is where something is needed, and this is who is asked first. */
    var needing by mutableStateOf<Sending?>(null)
    /** Moves the sheet of a phone out of the way of the map (true), or up. */
    var sheet: (away: Boolean) -> Unit = {}

    fun open(to: String) { place = null; if (model.joined || to in listOf("layers", "sos", "found", "report")) page = to else { later = to; model.asking = Model.Ask.JOIN } }
    /** What somebody wanted before the app asked who they are. It opens by itself once they have joined. */
    var later: String? = null
    fun look(vararg at: LatLng) { focus = Focus(at.toList()); sheet(true) }
    fun look(outline: List<List<Double>>) = look(*outline.filter { it.size == 2 }.map { LatLng(it[0], it[1]) }.toTypedArray())
    fun show(p: Pin) { pin = p.id; if (p.lat != null && p.lng != null) focus = Focus(listOf(LatLng(p.lat!!, p.lng!!))) }
    /** Shows it on the map and opens it. What is gone, or has no place, leads to the list it belongs to. */
    fun point(x: About, live: Live) {
        fun list(to: Tab) { pin = null; tab = to; sheet(false) }
        when (x.kind) {
            "pin" -> live.report(x.id)?.let { show(it); sheet(false) } ?: list(Tab.REPORTS)
            "need", "order" -> live.needs.firstOrNull { it.id == x.id || x.id != null && it.mine?.id == x.id }?.let { val p = it.polygon; if (p != null && p.size > 2) look(p) else look(LatLng(it.lat, it.lng)); if (live.staff) need = it.id else if (it.mine == null) list(Tab.JOBS) } ?: list(if (live.staff) Tab.PEOPLE else Tab.DETAILS)
            "offer" -> live.offers.firstOrNull { it.id == x.id }?.let { look(LatLng(it.lat, it.lng)); help = it.id } ?: list(Tab.PEOPLE)
            "area" -> live.areas.firstOrNull { it.id == x.id }?.let { a -> a.polygon?.takeIf { it.size > 2 }?.let(::look); area = a.id } ?: list(Tab.JOBS)
            "zone" -> live.zones.firstOrNull { it.id == x.id }?.let { look(it.polygon); zone = it.id } ?: list(Tab.JOBS)
            "walk" -> live.searchers.firstOrNull { it.id == x.id }?.let { look(LatLng(it.lat, it.lng)) } ?: list(Tab.PEOPLE)
            "team_chat" -> page = "center"
            "chat" -> page = if (live.chats) "chat" else "center"
            "task", "ground" -> list(Tab.JOBS)
            "join" -> list(Tab.PEOPLE)
            else -> list(Tab.DETAILS)
        }
    }
    fun draw(before: Boolean, at: LatLng? = null, need: Sending? = null, clear: Boolean = false) { if (!model.joined) { model.asking = Model.Ask.JOIN; return }; walked = before; clearing = clear; filtering = false; needing = need; shape(Outline.Kind.BOX, at); sheet(true); if (at != null) draft?.let { look(it.polygon) } }
    fun filter() { page = null; walked = false; clearing = false; needing = null; filtering = true; shape(Outline.Kind.BOX); sheet(true) }
    /** What can be seen of the map. A new outline is there at once, in its middle. */
    val sight = Aim()
    fun shape(kind: Outline.Kind, at: LatLng? = null) { (at ?: sight.at())?.let { draft = Outline.start(kind, it.latitude, it.longitude, (sight.across() ?: 600.0) * 0.5) } }
}

/** Where the window is folded, when it is. */
@Composable private fun fold(): FoldingFeature? {
    val activity = LocalActivity.current ?: return null
    return remember(activity) { WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).map { i -> i.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull() } }.collectAsState(null).value
}

@Composable fun Search() {
    val model = LocalModel.current; val live = model.live
    val page = rememberSaveable(model.caseId) { mutableStateOf<String?>(null) } // a form that is open belongs to the search it was opened in
    // An outline takes work, so it is kept like the form that follows it.
    val corners = rememberSaveable(model.caseId, stateSaver = Saver<Outline?, String>({ o -> o?.let { json.encodeToString(it) } }, { json.decodeFromString<Outline>(it) })) { mutableStateOf<Outline?>(null) }
    val walked = rememberSaveable(model.caseId) { mutableStateOf(false) }
    val desk = remember(model.caseId) { Desk(page, corners, walked, model) }
    val free = model.walk == null
    val leave = { if (free) model.leave() }
    BackHandler(free, leave)
    val context = LocalContext.current
    LaunchedEffect(live?.info?.id, live?.info?.card) { if (live != null) model.drawCard(context) }
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(model.alerts) { if (model.alerts > 0) haptics.performHapticFeedback(HapticFeedbackType.LongPress) }
    val walk = model.walk
    // Whoever sets off sees where they are, wherever that is. After that the map is theirs.
    var seen by rememberSaveable { mutableStateOf<String?>(null) }
    val off = walk?.takeIf { live != null && it.caseId == model.caseId && model.position != null }?.once
    LaunchedEffect(off, desk) { if (off != null && off != seen) { seen = off; desk.follow++ } }
    // Restarted without signal: the walk goes on and can be finished.
    // The form moves over when the search has loaded, with everything that was typed into it.
    val urgent = remember { movableContentOf { l: Live?, kind: String? -> Report(l, kind) { page.value = null } } }
    if (live == null && page.value in listOf("sos", "found")) return urgent(null, page.value)
    // Without signal somebody can be in trouble, or stand beside the missing person, even if their way isn't recorded.
    if (live == null && (walk != null || !model.online)) return Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp).widthIn(max = 560.dp), Arrangement.spacedBy(16.dp)) {
        if (walk == null) Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), Modifier, leave)
        if (model.unheard) Unheard()
        if (walk != null) { model.gpsProblem?.let { Text(it, color = MaterialTheme.colorScheme.error) }; Recording(walk) }
        if (!model.online) Hint(t(if (walk != null) "No signal, your phone is recording" else "Can’t reach the server"))
        Row(Modifier.fillMaxWidth()) {
            val c = MaterialTheme.colorScheme
            Action(Icons.Default.Favorite, t("I found them"), c.tertiaryContainer, c.onTertiaryContainer) { page.value = "found" }
            Action(Icons.Default.CrisisAlert, t("SOS"), c.error, c.onError) { page.value = "sos" }
        }
        Emergency()
    }
    if (live == null) return Box(Modifier.fillMaxSize().safeDrawingPadding(), Alignment.Center) {
        CircularProgressIndicator()
        Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), Modifier.align(Alignment.TopStart).padding(12.dp), leave)
    }

    val shares by produceState(emptyMap<String, Int>(), live.areas, live.cells.size / 20) {
        value = withContext(Dispatchers.Default) { live.areas.associate { a -> a.id to Math.round(Geo.coverage(a.polygon.orEmpty()) { it in live.cells } * 100).toInt() } }
    }
    // A screen reader must not wander into what a page covers.
    BoxWithConstraints(Modifier.fillMaxSize().then(if (desk.page == null) Modifier else Modifier.clearAndSetSemantics {})) {
        val fold = fold()?.takeIf { it.state == FoldingFeature.State.HALF_OPENED }; val density = LocalDensity.current
        val total = maxWidth; val tall = maxHeight >= 600.dp; val wide = total >= 600.dp; val roomy = maxWidth >= 1000.dp
        // The same map moves between the layouts, so it keeps its place when the phone is folded or turned.
        val map = remember { movableContentOf { modifier: Modifier, bottom: Int -> Map(desk, modifier, bottom) } }
        DisposableEffect(desk, live.staff, live.info.status, roomy) {
            model.keys = { code -> shortcut(code, desk, live, roomy) }
            onDispose { model.keys = { false } }
        }
        LaunchedEffect(wide) { model.broad = wide }
        @Composable fun over(modifier: Modifier) = Box(modifier) {
            val airy = total >= if (desk.chat && live.chats) 1360.dp else 1000.dp; val beside = if (airy && model.filters) FILTERS + 12.dp else 0.dp
            map(Modifier.fillMaxSize(), 0)
            if (beside > 0.dp) Filters(live, desk, Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.End)).padding(top = 12.dp, end = 72.dp, bottom = 12.dp))
            Tools(live, desk, roomy, airy, Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.End)).padding(12.dp))
            if (wide && fold == null) Row(Modifier.align(Alignment.TopStart).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)).padding(12.dp), Arrangement.spacedBy(8.dp)) {
                if (!model.paneled && free) Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), onClick = leave)
                Round(if (model.paneled) Icons.AutoMirrored.Filled.MenuOpen else Icons.Default.Menu, t(if (model.paneled) "Hide" else "Details")) { model.paneled = !model.paneled }
            }
            val low = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(12.dp).padding(end = if (beside > 0.dp) beside + 60.dp else 0.dp)
            if (roomy && tall && !desk.drawing && desk.aiming == null && model.focus == null) Legend(live, low.padding(start = 40.dp, end = 12.dp))
            Drawing(desk, low)
            Targeting(desk, low)
            Column(Modifier.align(Alignment.TopCenter).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)).padding(start = if (!wide || fold != null) 12.dp else if (model.paneled) 72.dp else 128.dp, end = 72.dp + beside, top = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) { Alarm(live, desk, Modifier); Finder(live, desk); OnlyThese() }
        }
        @Composable fun pane(modifier: Modifier) = Pane(live, desk, shares, if (free) leave else null, !(desk.chat && live.chats && roomy), modifier)
        LaunchedEffect(wide || fold != null) { if (wide || fold != null) desk.sheet = { low -> if (!low) model.paneled = true } }
        val job = live.job?.mine?.id; val asked = remember { mutableStateOf(job) }
        LaunchedEffect(job) { if (job != null && job != asked.value) model.paneled = true; asked.value = job }
        LaunchedEffect(desk.pin, model.walk != null) { if (desk.pin != null || model.walk != null) model.paneled = true }
        when {
            // A phone standing half open on a table: the map above the fold, everything to press below it.
            fold != null && fold.orientation == FoldingFeature.Orientation.HORIZONTAL -> Column {
                over(Modifier.fillMaxWidth().height(with(density) { fold.bounds.top.toDp() }))
                Spacer(Modifier.height(with(density) { fold.bounds.height().toDp() }))
                Surface(Modifier.fillMaxWidth().weight(1f), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Row(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))) {
                        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 8.dp)) {
                            Row {
                                if (free) IconButton(leave, Modifier.padding(start = 4.dp, top = 2.dp)) { Icon(Icons.AutoMirrored.Filled.ArrowBack, t("Back")) }
                                Panel(live, !(desk.chat && live.chats && roomy), desk, Modifier)
                            }
                        }
                        LazyColumn(Modifier.weight(1f).fillMaxHeight()) { rows(live, desk, shares, model.layers, model.focus != null) }
                    }
                }
            }
            wide -> Row {
                val book = fold != null
                if (book || model.paneled) pane(Modifier.fillMaxHeight().width(if (book) with(density) { fold!!.bounds.left.toDp() } else (total * 0.34f).coerceIn(320.dp, 420.dp)))
                if (book) Spacer(Modifier.width(with(density) { fold!!.bounds.width().toDp() }))
                over(Modifier.weight(1f).fillMaxHeight())
                if (desk.chat && live.chats && roomy) Surface(Modifier.width(360.dp).fillMaxHeight(), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Column(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.End))) {
                        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) { Text(t("Chat"), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge); IconButton({ desk.chat = false }) { Icon(Icons.Default.Close, t("Close")) } }
                        ChatView(live, Modifier.weight(1f)) { desk.look(it) }
                    }
                }
            }
            else -> Phone(live, desk, shares, if (free) leave else null) { m, b -> map(m, b) }
        }
    }
    BackHandler(desk.pin != null) { desk.pin = null }
    BackHandler(desk.drawing) { desk.draft = null }
    BackHandler(desk.aiming != null) { desk.aiming = null }
    if (desk.help != null) HelpCard(live, desk)
    if (desk.need != null) NeedCard(live, desk)
    if (desk.area != null) AreaCard(live, desk, shares)
    if (desk.zone != null) ZoneCard(live, desk)
    NeedForm(live, desk)
    if (desk.here != null) HereMenu(live, desk)
    desk.talk?.let { TalkPage(live, it) { desk.talk = null } }
    // What a notification, the centre or a person's row asked for.
    LaunchedEffect(model.wish) {
        val wish = model.wish ?: return@LaunchedEffect
        desk.page = null; desk.help = null; desk.need = null; desk.area = null; desk.zone = null; desk.talk = null; desk.here = null; model.wish = null
        when (wish) { is Model.Wish.Talk -> desk.talk = wish.with; is Model.Wish.Open -> desk.point(wish.about, live) }
    }
    // Once by itself, later from the panel.
    LaunchedEffect(live.info.id, live.info.thanks) { if (live.info.thanks) { delay(1000); if (desk.page == null && model.wish == null && model.firstTime("thanks ${live.info.id}")) desk.page = "thanks" } }
    // The guide opens by itself once, and once more for who becomes part of the team.
    val quiet = live.info.status == "active" && model.walk == null && model.wish == null && model.asking == null && model.offer == null && desk.page == null && desk.talk == null && desk.pin == null
    LaunchedEffect(live.staff, quiet) { delay(1000); if (quiet && model.firstTime(if (live.staff) "guideTeam" else "guide")) desk.page = "guide" }
    LaunchedEffect(model.asking) { if (model.asking == null) { if (model.joined) desk.later?.let { desk.page = it }; desk.later = null } }
    // Taken on: the panel shows the task, and the map the way from here to there.
    val taken = live.taken; val before = remember { mutableStateOf(taken) }
    LaunchedEffect(taken) {
        if (taken != null && taken != before.value && model.focus != null) {
            desk.pin = null
            desk.focus = Focus(listOfNotNull(model.position?.let { LatLng(it.lat, it.lng) }) + (live.job?.let { listOf(LatLng(it.lat, it.lng)) } ?: live.own?.second?.polygon.orEmpty().filter { it.size == 2 }.map { LatLng(it[0], it[1]) }))
        }
        before.value = taken
    }
    val close = { desk.page = null }
    if (model.volunteer && desk.page == null) Confirm(t("Do you offer other help too?"), t("Your search is being recorded already. If you have a dog, a drone or a car, or would go where you are needed, tell the team."), t("Yes, I offer help"), close = { model.volunteer = false }, no = t("Now I only search")) { desk.page = "offer" }
    when (desk.page) {
        "start" -> Start(close)
        "report" -> Report(live, null, desk.place, { desk.page = "found" }, close)
        "sos", "found" -> urgent(live, desk.page)
        "chat" -> Page(t("Chat"), close) { Column(Modifier.padding(it)) { // the call for help stands above the messages, it would cover the newest one
            Alarm(live, desk, Modifier.padding(horizontal = 12.dp).padding(bottom = 8.dp).align(Alignment.CenterHorizontally)); ChatView(live, Modifier.weight(1f)) { at -> desk.page = null; desk.look(at) }
        } }
        "offer" -> Offer(live, close)
        "thanks" -> Together(live.info.name, close)
        "layers" -> LayerForm(live, desk, close)
        "find" -> Find(live, desk, close)
        "walks" -> Walks(live, desk.walker, close)
        "invite" -> Invite(live, close)
        "manage" -> Manage(live, { desk.open(it) }, close)
        "edit" -> CaseForm(live.info, close)
        "center" -> Center(close) { desk.look(it) }
        "guide" -> Guide(live.staff, close, live.staff, live.role == "admin", if (!live.staff) null else { what ->
            desk.page = null
            when (what) {
                "reports" -> { desk.tab = Tab.REPORTS; desk.sheet(false) }
                "people" -> { desk.tab = Tab.PEOPLE; desk.sheet(false) }
                "area" -> desk.draw(false)
                "call" -> { desk.sheet(true); desk.aiming = Aiming(null) }
                "messages" -> desk.page = "center"
                else -> desk.page = what
            }
        })
        "privacy" -> Privacy(live.settings, close)
        "rules" -> RulesForm(live, close)
        "contact" -> ContactForm(close)
        "close" -> CloseForm(close)
        "ground" -> GroundForm(live, desk.draft?.polygon.orEmpty(), { desk.draft = null }, close)
        "what" -> What(desk)
        "notice" -> Prompt(t("Announcement"), t("Announcement"), live.info.notice.orEmpty(), t("Save"), 3, true, t(if ((live.settings?.place ?: 0) > 0) "Only those who may see the exact place see it, and get it as a notification too." else "Everyone sees it highlighted at the top of the details."), close) { x -> model.launch { act("PATCH", "") { put("notice", x) } } }
    }
    if (desk.page != null && desk.page !in setOf("sos", "found", "chat")) Box(Modifier.fillMaxSize()) { Alarm(live, desk, Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(12.dp).padding(bottom = 104.dp)) }
}

private fun shortcut(code: Int, desk: Desk, live: Live, roomy: Boolean): Boolean {
    val staff = live.staff
    when (code) {
        KeyEvent.KEYCODE_K -> desk.satellite = !desk.satellite
        KeyEvent.KEYCODE_L -> desk.follow++
        KeyEvent.KEYCODE_F -> desk.open("find")
        KeyEvent.KEYCODE_J -> if (!live.chats) return false else if (roomy) desk.chat = !desk.chat else desk.open("chat")
        KeyEvent.KEYCODE_D -> if (staff && live.info.status == "active") desk.draw(false) else return false
        KeyEvent.KEYCODE_I -> if (staff) desk.open("invite") else return false
        KeyEvent.KEYCODE_E -> if (staff) desk.open("edit") else return false
        else -> return false
    }
    return true
}

@Composable private fun Map(desk: Desk, modifier: Modifier, bottom: Int) {
    val model = LocalModel.current; val live = model.live ?: return
    for ((sort, id) in listOf("pins" to desk.pin, "needs" to desk.need, "offers" to desk.help, "jobs" to desk.area, "zones" to desk.zone)) LaunchedEffect(id) { if (id != null) model.opened = "$sort $id" }
    MapPane(live, model.position, modifier, picture(live.info.photo), desk.satellite, desk.follow, isWide() || desk.tab == Tab.JOBS || desk.drawing || model.walk != null || live.staff || model.only != null || model.focus != null, bottom, model.layers, desk.focus, { desk.draft }, desk.drawing,
        onTap = { desk.draft = desk.draft?.plus(it.latitude, it.longitude) }, onGrab = { id, to -> desk.draft = desk.draft?.moved(id, to.latitude, to.longitude) }, sight = desk.sight, onPin = { desk.pin = it; desk.sheet(false) },
        aim = desk.aim.takeIf { desk.aiming != null }, onHelp = { desk.help = it }, onNeed = if (live.staff) ({ desk.need = it }) else null, path = if (model.walk?.caseId == live.info.id) model.path else emptyList(), tracks = model.walk?.caseId == live.info.id && !desk.drawing && desk.aiming == null, onArea = if (desk.drawing || desk.aiming != null) null else ({ desk.area = it }), onZone = if (desk.drawing || desk.aiming != null) null else ({ desk.zone = it }), onHold = if (desk.drawing || desk.aiming != null || live.info.status != "active") null else ({ desk.here = it }), held = desk.here, onDrop = { id, at -> live.offers.firstOrNull { it.id == id }?.let { desk.order = Sending(it, at) } })
}

/** One hand on a phone: the map fills the screen, the rest is in a sheet at the bottom. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Phone(live: Live, desk: Desk, shares: Map<String, Int>, leave: (() -> Unit)?, map: @Composable (Modifier, Int) -> Unit) {
    var peek by remember { mutableIntStateOf(0) }
    val layers = LocalModel.current.layers
    val density = LocalDensity.current; val state = rememberBottomSheetScaffoldState(rememberStandardBottomSheetState(skipHiddenState = false)); val scope = rememberCoroutineScope(); val list = rememberLazyListState()
    val screen = LocalWindowInfo.current.containerSize.height
    LaunchedEffect(desk, screen) { desk.sheet = { away -> scope.launch { if (away) { list.scrollToItem(0); if (peek > screen * 0.4) state.bottomSheetState.hide() else state.bottomSheetState.partialExpand() } else { state.bottomSheetState.expand(); list.animateScrollToItem(1) } } } }
    BackHandler(state.bottomSheetState.currentValue == SheetValue.Expanded) { scope.launch { list.scrollToItem(0); state.bottomSheetState.partialExpand() } }
    val drawing = desk.drawing || desk.aiming != null; val model = LocalModel.current
    // Pushed down, only the name is left. The panel comes back when somebody needs an answer, or something is wrong.
    val away = state.bottomSheetState.targetValue == SheetValue.Hidden && !drawing
    LaunchedEffect(drawing, live.job?.mine?.status, model.unheard, model.gpsProblem) { if (!drawing && state.bottomSheetState.currentValue == SheetValue.Hidden) state.bottomSheetState.partialExpand() }
    LaunchedEffect(model.focus != null) { if (model.focus != null) { list.scrollToItem(0); state.bottomSheetState.partialExpand() } }
    val bar = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    var alarm by remember { mutableIntStateOf(0) }
    Box(Modifier.fillMaxSize()) {
    BottomSheetScaffold(
        scaffoldState = state, sheetPeekHeight = if (drawing) 0.dp else with(density) { peek.toDp() } + 96.dp + bar, sheetSwipeEnabled = !drawing,
        sheetContent = {
            LazyColumn(Modifier.fillMaxHeight(0.88f), list, PaddingValues(bottom = bar + 16.dp)) {
                item("panel") { Panel(live, true, desk, Modifier.onSizeChanged { peek = it.height }) }
                rows(live, desk, shares, layers, model.focus != null)
            }
        },
    ) {
        Box(Modifier.fillMaxSize()) {
            map(Modifier.fillMaxSize(), if (drawing) 0 else if (away) with(density) { (96.dp + bar).roundToPx() } else peek + with(density) { 128.dp.roundToPx() })
            Column(Modifier.fillMaxWidth().safeDrawingPadding().padding(12.dp), Arrangement.spacedBy(12.dp)) {
                if (alarm > 0) Spacer(Modifier.height(with(density) { alarm.toDp() }))
                Row {
                    if (leave != null) Round(Icons.AutoMirrored.Filled.ArrowBack, t("Back"), onClick = leave)
                    Column(Modifier.weight(1f).padding(horizontal = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) { Finder(live, desk); OnlyThese() }
                    Tools(live, desk, false, false)
                }
            }
            Drawing(desk, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(12.dp))
            Targeting(desk, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(12.dp))
        }
    }
        AnimatedVisibility(away, Modifier.align(Alignment.BottomCenter), slideInVertically { it }, slideOutVertically { it }) {
            val back: () -> Unit = { scope.launch { state.bottomSheetState.partialExpand() } }
            Surface(back, Modifier.fillMaxWidth().pointerInput(Unit) { detectVerticalDragGestures { _, y -> if (y < -4) back() } }, shape = BottomSheetDefaults.ExpandedShape, color = MaterialTheme.colorScheme.surfaceContainerLow, shadowElevation = 4.dp) {
                Column(Modifier.navigationBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                    BottomSheetDefaults.DragHandle()
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Face(live.info.photo, 44.dp)
                        Text(live.info.name.ifEmpty { t("Closed search") }, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (live.info.status == "active") {
                            val c = MaterialTheme.colorScheme
                            if (model.walk == null && !live.held && (live.can.ground || !model.joined) && live.role != "pending") Small(Icons.AutoMirrored.Filled.DirectionsWalk, t("Search"), c.primary, c.onPrimary) { desk.open("start") }
                            Small(Icons.Default.AddLocationAlt, t("Report"), c.secondaryContainer, c.onSecondaryContainer) { desk.open("report") }
                            Small(Icons.Default.CrisisAlert, t("SOS"), c.error, c.onError) { desk.open("sos") }
                        }
                    }
                }
            }
        }
        // Above the sheet too: opened, it covers nearly the whole screen of a small phone.
        Box(Modifier.fillMaxWidth().safeDrawingPadding().padding(horizontal = 12.dp).onSizeChanged { alarm = it.height }) { Alarm(live, desk, Modifier.padding(top = 12.dp)) }
    }
}

@Composable private fun Small(icon: ImageVector, name: String, color: Color, ink: Color, tap: () -> Unit) =
    FilledIconButton(tap, Modifier.size(48.dp), colors = IconButtonDefaults.filledIconButtonColors(color, ink)) { Icon(icon, name) }

/** The same content standing beside the map. It scrolls as one, so it also fits a phone on its side. */
@Composable private fun Pane(live: Live, desk: Desk, shares: Map<String, Int>, leave: (() -> Unit)?, chat: Boolean, modifier: Modifier) = Surface(modifier, color = MaterialTheme.colorScheme.surfaceContainerLow) {
    val layers = LocalModel.current.layers; val focused = LocalModel.current.focus != null; val walking = LocalModel.current.walk != null
    LazyColumn(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start)), contentPadding = WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical).add(WindowInsets(0, 8, 0, 16)).asPaddingValues()) {
        val report = live.pins.any { it.id == desk.pin }
        // An opened report comes first. Whoever is out there keeps SOS and Finish in sight.
        if (walking || !report) item("panel") { Column { // one item: the way back comes after a walk, and would appear above the edge
            if (leave != null) IconButton(leave, Modifier.padding(start = 4.dp)) { Icon(Icons.AutoMirrored.Filled.ArrowBack, t("Back")) }
            Panel(live, chat, desk, Modifier)
        } }
        rows(live, desk, shares, layers, focused)
    }
}

private fun LazyListScope.rows(all: Live, desk: Desk, shares: Map<String, Int>, layers: Layers, focused: Boolean) {
    val pin = desk.pin?.let { all.report(it) }
    if (pin != null) return item("report") { PinDetail(all, pin, desk) }
    if (focused) return item("who") { Who(all.info) }
    val live = all.seen(layers)
    val tabs = if (live.staff) Tab.entries else listOf(Tab.DETAILS, Tab.JOBS)
    val tab = desk.tab.takeIf { it in tabs } ?: Tab.DETAILS
    item("tabs") {
        PrimaryTabRow(tabs.indexOf(tab), Modifier.padding(bottom = 8.dp), containerColor = Color.Transparent) {
            for (x in tabs) Tab(x == tab, { desk.tab = x; if (x != Tab.DETAILS) desk.sheet(false) }, Modifier.heightIn(min = 48.dp)) {
                val n = when (x) { Tab.REPORTS -> all.pins.count { it.status == "open" }; Tab.PEOPLE -> live.team.count { it.role == "pending" }; else -> 0 }
                BadgedBox({ if (n > 0) Badge(Modifier.offset(8.dp, (-4).dp)) { Text("$n") } }) { Text(t(x.title), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge) }
            }
        }
    }
    val less = when (tab) {
        Tab.REPORTS -> all.pins.size - live.pins.size
        Tab.JOBS -> all.areas.size + all.tasks.size + all.zones.size + all.needs.size - live.areas.size - live.tasks.size - live.zones.size - live.needs.size
        Tab.PEOPLE -> all.searchers.size + all.offers.size - live.searchers.size - live.offers.size
        Tab.DETAILS -> if (all.staff) 0 else all.pins.size - live.pins.size
    }
    if (less > 0) item("less") { val model = LocalModel.current
        Item({ Text(t("The filter hides {n} here.", "n" to less)) }, leadingContent = { Icon(Icons.Default.FilterList, null) }, trailingContent = { TextButton({ model.showAll() }) { Text(t("Show everything")) } })
    }
    when (tab) {
        Tab.DETAILS -> details(live, desk, desk.briefs)
        Tab.REPORTS -> reports(live, desk)
        Tab.JOBS -> jobs(live, desk, shares)
        Tab.PEOPLE -> people(live, desk, less == 0)
    }
}

@Composable private fun Round(icon: ImageVector, label: String, modifier: Modifier = Modifier, onClick: () -> Unit) =
    SmallFloatingActionButton(onClick, modifier.size(48.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh, contentColor = MaterialTheme.colorScheme.onSurface) { Icon(icon, label) }

@Composable private fun Tools(live: Live, desk: Desk, roomy: Boolean, airy: Boolean, modifier: Modifier = Modifier) = Column(modifier, Arrangement.spacedBy(12.dp)) {
    val model = LocalModel.current; val active = live.info.status == "active"
    var menu by remember { mutableStateOf(false) }
    if (live.staff) Box {
        Round(Icons.Default.ManageAccounts, t("Coordination")) { menu = true }
        DropdownMenu(menu, { menu = false }) {
            @Composable fun line(label: String, icon: ImageVector, act: () -> Unit) = DropdownMenuItem({ Text(t(label)) }, { menu = false; act() }, leadingIcon = { Icon(icon, null) })
            line("Announcement", Icons.Default.Campaign) { desk.open("notice") }
            line("Invite", Icons.Default.PersonAdd) { desk.open("invite") }
            line("Settings", Icons.Default.Settings) { desk.open("manage") }
            HorizontalDivider()
            if (active) line("Close the search", Icons.Default.CheckCircle) { desk.open("close") }
            else if (live.role == "admin") line("Reopen", Icons.Default.Refresh) { model.launch { act("POST", "status") { put("status", "active") } } }
        }
    }
    Round(if (model.layers.less) Icons.Default.FilterList else Icons.Default.Layers, t("Map layers")) { if (airy) model.filters = !model.filters else desk.open("layers") }
    SmallFloatingActionButton({ desk.open("center") }, Modifier.size(48.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh, contentColor = MaterialTheme.colorScheme.onSurface) { Bell() }
    if (roomy && live.chats) Round(Icons.AutoMirrored.Filled.Chat, t("Chat")) { desk.chat = !desk.chat }
    if (model.position != null) Round(Icons.Default.MyLocation, t("On map")) { desk.follow++ }
}

/** Somebody needs help, or somebody was found: nobody may miss it, whatever else is open. */
@Composable private fun Alarm(live: Live, desk: Desk, modifier: Modifier) {
    val model = LocalModel.current
    val all = live.pins.filter { (it.status == "open" && (it.type == "sos" || it.type == "found") || it.status == "verified" && it.type == "sos") && !it.mine && it.id !in model.muted && System.currentTimeMillis() - it.t < 12 * 3_600_000 }
    val p = all.firstOrNull { it.type == "sos" } ?: all.firstOrNull() ?: return // whoever needs help comes first
    val sos = p.type == "sos"; val c = MaterialTheme.colorScheme
    Surface(modifier.widthIn(max = 560.dp).semantics { liveRegion = LiveRegionMode.Assertive }, RoundedCornerShape(28.dp), if (sos) c.error else c.tertiaryContainer, if (sos) c.onError else c.onTertiaryContainer, shadowElevation = 6.dp) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (sos) Icons.Default.Sos else Icons.Default.Favorite, null)
            Text((if (sos) t("{who} needs help", "who" to (p.author?.let(::who) ?: t("A searcher"))) else if (p.quiet) t("Found? Only the organisers know") else t("Someone reported finding them")) + if (all.size > 1) " (+${all.size - 1})" else "", Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 8.dp), style = MaterialTheme.typography.titleSmall)
            Call(p.phone)
            if (!p.hidden) TextButton({ desk.page = null; desk.show(p); desk.sheet(false) }, colors = ButtonDefaults.textButtonColors(contentColor = LocalContentColor.current)) { Text(t("Show")) }
            IconButton({ model.muted += p.id }) { Icon(Icons.Default.Close, t("Hide")) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Drawing(desk: Desk, modifier: Modifier) {
    val o = desk.draft ?: return; val most = if (desk.filtering) Double.MAX_VALUE else if (desk.walked) Outline.LARGEST else Outline.WIDEST
    val model = LocalModel.current; var sure by remember { mutableStateOf(false) }
    if (sure) Confirm(t("Remove the searched ground here?"), t("Everything walked in this area until now stops counting, and this can’t be undone. What somebody walks here from now on counts again. Ground marked by hand stays; delete it in the list."), t("Delete"), true, { sure = false }) {
        model.launch { if (act("POST", "clear") { outline(o.polygon) }) { desk.draft = null; toast = t("Removed from the map") } }
    }
    ElevatedCard(modifier.widthIn(max = 520.dp), RoundedCornerShape(28.dp)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf(Outline.Kind.BOX to "Rectangle", Outline.Kind.CIRCLE to "Circle", Outline.Kind.FREE to "Draw").forEachIndexed { i, (k, name) -> SegmentedButton(o.kind == k, { if (k != o.kind) o.becoming(k)?.let { desk.draft = it } ?: desk.shape(k) }, SegmentedButtonDefaults.itemShape(i, 3)) { Text(t(name), maxLines = 1) } }
            }
            Text(when (o.kind) { Outline.Kind.BOX -> "${km(o.width)} × ${km(o.height)}"; Outline.Kind.CIRCLE -> t("Radius {km}", "km" to km(o.radius))
                else -> if (o.corners.size < 3) t("Tap the corners of the area on the map.") else t("{n} corners. Save when the outline is complete.", "n" to o.corners.size) }, style = MaterialTheme.typography.titleMedium)
            if (o.km2 > most) Text(t("The area is too large (max. {max} km²).", "max" to most.toInt()), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            else if (o.kind != Outline.Kind.FREE) Hint(t(if (o.kind == Outline.Kind.BOX) "Pull the corners, turn it with the arrow, move it by the middle." else "Pull the edge, move it by the middle."))
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                TextButton({ desk.draft = null }) { Text(t("Cancel")) }
                if (o.kind == Outline.Kind.FREE) TextButton({ desk.draft = o.undone() }, enabled = o.corners.isNotEmpty()) { Text(t("Undo")) }
                Spacer(Modifier.weight(1f))
                val n = desk.needing
                if (desk.filtering) Button({ model.only = null; model.area = o.polygon; desk.draft = null }, enabled = o.fits(most)) { Text(t("Only this area")) }
                else if (n == null) Button({ if (desk.clearing) sure = true else desk.page = if (desk.walked) "ground" else "what" }, enabled = o.fits(most)) { Text(t(if (desk.walked) "Save" else "Next")) }
                else Button({ val p = o.polygon; desk.order = n.copy(at = LatLng(p.map { it[0] }.average(), p.map { it[1] }.average()), polygon = p, km2 = o.km2); desk.draft = null; desk.needing = null }, enabled = o.fits(most)) { Text(t("Next")) }
            }
        }
    }
}

/** The part that is always visible: who, how many are out, and what one can do. */
@Composable private fun Panel(live: Live, chat: Boolean, desk: Desk, modifier: Modifier) {
    val open = desk::open
    val model = LocalModel.current; val context = LocalContext.current; val go = starter()
    val active = live.info.status == "active"
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp), Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Face(live.info.photo, 52.dp)
            Column {
                Text(live.info.name.ifEmpty { t("Closed search") }, style = MaterialTheme.typography.titleLarge) // the name is not public any more
                Text(if (active) t("{n} searching now", "n" to live.stats.live) else t(if (live.info.status == "found") "Found" else "Closed"), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (model.unheard) Unheard()
        if (model.left) Left()
        model.gpsProblem?.let {
            Card(colors = CardDefaults.cardColors(MaterialTheme.colorScheme.errorContainer)) {
                Column(Modifier.padding(12.dp)) {
                    Text(it)
                    TextButton({ go(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }) { Text(t("Open Settings")) }
                }
            }
        }
        if (live.info.thanks) Button({ desk.page = "thanks" }, Modifier.fillMaxWidth().heightIn(min = 56.dp), colors = ButtonDefaults.buttonColors(colorResource(R.color.green), colorResource(R.color.solid))) {
            Icon(Icons.Default.Favorite, null); Spacer(Modifier.width(8.dp)); Text(t("What we did together"), style = MaterialTheme.typography.titleMedium)
        }
        if (live.settings?.outcome == "dead") Hint(t("Not found alive. Only the team sees this."))
        val walk = model.walk
        DangerCard(live, true)
        DutyCard(live, desk)
        live.own?.let { (kind, j) -> Card { JobRow(live, kind, j, j.polygon?.let { p -> remember(j.id, live.cells) { Math.round(Geo.coverage(p) { it in live.cells } * 100).toInt() } }, desk) { open("start") } } }
        if (model.briefs) Brief(live.info) else if (walk != null && !live.info.notice.isNullOrEmpty() && (live.info.notice_t ?: 0.0) > walk.started) Brief(live.info, only = true)
        val focus = model.focus != null
        if (live.staff && active && walk == null && !focus) Waiting(live, desk)
        // One question at a time: a request waits for yes or no, and on the way searching is only a link on the card.
        val asked = if (walk == null) live.job?.mine?.status else null
        if (walk != null) Recording(walk)
        else if (live.held || focus) {} // what to do is on the card
        else if (active && asked == null && (live.can.ground || !model.joined) && live.role != "pending" && live.duty == null) {
            // One thing stands out. Whoever is available already needs only this.
            Button({ open("start") }, Modifier.fillMaxWidth().heightIn(min = 60.dp)) { Icon(Icons.AutoMirrored.Filled.DirectionsWalk, null); Spacer(Modifier.width(8.dp)); Text(t("Search"), style = MaterialTheme.typography.titleMedium) }
        }
        else if (active && asked == null) {
            val ground = live.can.ground || !model.joined; val pending = live.role == "pending"
            Big(t(if (pending) "Waiting for approval" else if (ground) "Start searching" else "Ask to join"), !pending) { if (ground) open("start") else model.launch { askToJoin() } }
        }
        // Somebody in trouble, or beside the missing person, must not have to answer a request first.
        if (active) Row(Modifier.fillMaxWidth()) {
            val c = MaterialTheme.colorScheme
            if (live.staff && asked == null && walk == null && !focus) Action(Icons.Default.PersonPinCircle, t("New task"), c.secondaryContainer, c.onSecondaryContainer) { desk.sheet(true); desk.aiming = Aiming(null) }
            Action(Icons.Default.AddLocationAlt, t("Report"), c.secondaryContainer, c.onSecondaryContainer) { open("report") }
            if (walk == null && !live.staff && !live.held && !focus && asked == null && (live.can.ground || !model.joined) && live.role != "pending" && live.duty == null) Action(Icons.Default.VolunteerActivism, t("Help in another way"), c.secondaryContainer, c.onSecondaryContainer) { open("offer") }
            if (live.chats && chat && asked != "sent") Action(Icons.AutoMirrored.Filled.Chat, t("Chat"), c.secondaryContainer, c.onSecondaryContainer) { open("chat") }
            Action(Icons.Default.CrisisAlert, t("SOS"), c.error, c.onError) { open("sos") }
        }
        if (focus) TextButton({ model.showAll() }, Modifier.align(Alignment.CenterHorizontally)) { Text(t("Show everything")) }
        val note = when {
            !model.online -> (if (walk == null) t("Can’t reach the server") else t("No signal · {n} points waiting on your phone", "n" to model.waiting)) + (model.savedAt?.let { "\n" + t("Last updated: {when}", "when" to time(it.toDouble())) } ?: "")
            walk == null && model.waiting + model.unsent > 0 -> t("Waiting to be sent: {n}", "n" to model.waiting + model.unsent)
            else -> null
        }
        if (note != null) Hint(note)
    }
}
/** Who is missing and what the team has announced, before anything to press. A tap shows all of it. On a walk (`only`) the announcement alone. */
@Composable private fun Brief(c: Case, only: Boolean = false) {
    var all by rememberSaveable { mutableStateOf(false) }
    @Composable fun line(icon: ImageVector, text: String, most: Int, strong: Boolean = false) = Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        Text(text, style = if (strong) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium, maxLines = if (all) Int.MAX_VALUE else most, overflow = TextOverflow.Ellipsis)
    }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { all = !all }, Arrangement.spacedBy(8.dp)) {
        c.notice?.takeIf { it.isNotEmpty() }?.let { line(Icons.Default.Campaign, it, 3, true) }
        if (!only) {
            line(Icons.Default.Schedule, t("Last seen") + ": " + listOf(time(c.seen_at), c.seen_place).filter { it.isNotEmpty() }.joinToString(", "), 2)
            if (c.clothing.isNotEmpty()) line(Icons.Default.Checkroom, c.clothing, 2)
        }
    }
}
/** All that somebody on their way has to know about the missing person: how to recognise them, and what to do. */
@Composable private fun Who(c: Case) = Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
    Face(c.photo, 150.dp)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        if (c.clothing.isNotEmpty()) Column { Text(t("Clothing"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant); Text(c.clothing) }
        if (c.tell.isNotEmpty()) TellList(c.tell)
        if (c.description.isNotEmpty()) Text(c.description)
    }
}
@Composable private fun Quiet(text: String, icon: ImageVector, modifier: Modifier = Modifier.fillMaxWidth(), go: () -> Unit) =
    FilledTonalButton(go, modifier.heightIn(min = 52.dp), contentPadding = PaddingValues(horizontal = 8.dp)) { Icon(icon, null); Spacer(Modifier.width(6.dp)); Text(t(text), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
/** The first screen of the team: only what somebody has to decide. */
@Composable private fun Waiting(live: Live, desk: Desk) {
    val model = LocalModel.current; val all = live.decisions; var most by remember { mutableIntStateOf(3) }; val helpers = live.offers.count { it.status != "contacted" }
    @Composable fun small(icon: ImageVector, name: String, go: () -> Unit) = IconButton(go) { Icon(icon, name) }
    @Composable fun line(icon: ImageVector, tint: Color, title: String, sub: String, go: () -> Unit, buttons: @Composable () -> Unit = {}) = Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = go).heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = tint)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 6.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        buttons()
    }
    val box = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainerHighest)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (all.isEmpty()) Hint(t("Nothing is waiting for you right now."))
        else Card(shape = RoundedCornerShape(16.dp), colors = box) {
            for (d in all.take(most)) when (d) {
                is Decision.Report -> { val p = d.pin; val kind = t(pinNames[p.type] ?: "Other"); val name = p.text?.ifEmpty { null } ?: kind; val urgent = p.type == "sos" || p.type == "found"
                    line(pinIcons[p.type] ?: Icons.Default.Flag, if (urgent) MaterialTheme.colorScheme.error else colorResource(R.color.violet), name, kind + " · " + time(p.t), { desk.show(p); desk.sheet(false) }) {
                        if (!urgent) {
                            small(Icons.Default.Check, t("Confirm") + ": " + name) { model.launch { change("pins", p.id, "verified") } }
                            small(Icons.Default.Close, t("Rule out") + ": " + name) { model.launch { change("pins", p.id, "rejected") } }
                        }
                    } }
                is Decision.Request -> line(Icons.Default.PersonPinCircle, colorResource(R.color.asked), d.need.text, t("Nobody has taken it yet"), { desk.need = d.need.id })
                is Decision.Join -> { val m = d.member
                    line(Icons.Default.PersonAdd, MaterialTheme.colorScheme.primary, who(m.name), t("Asking to join"), { desk.pin = null; desk.tab = Tab.PEOPLE; desk.sheet(false) }) {
                        small(Icons.Default.Check, t("Let in") + ": " + who(m.name)) { model.role(m.user_id, "trusted") }
                        small(Icons.Default.Close, t("Refuse") + ": " + who(m.name)) { model.role(m.user_id, null) }
                    } }
            }
            if (all.size > most) TextButton({ most += 10 }, Modifier.fillMaxWidth()) { Text(t("Show all {n}", "n" to all.size)) }
        }
        if (helpers > 0) Card({ desk.pin = null; desk.tab = Tab.PEOPLE; desk.sheet(false) }, Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), colors = box) {
            Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Icon(Icons.Default.Person, null, tint = colorResource(R.color.green)); Text(t("Who offered help"), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Text("$helpers", style = MaterialTheme.typography.titleMedium); Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null)
            }
        }
    }
}
/** Stays until it is sent: nobody may believe that help is on the way when it is not. */
@Composable fun Unheard() = Card(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, colors = CardDefaults.cardColors(MaterialTheme.colorScheme.errorContainer)) {
    Column(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp)) {
        val model = LocalModel.current
        Text(t(if (model.stuck) "This could not be delivered, so nobody knows about it. Call 112!" else "This has not been sent yet, so nobody knows about it. Call 112!"), style = MaterialTheme.typography.titleMedium)
        var asking by remember { mutableStateOf(false) }
        Emergency()
        Row(Modifier.align(Alignment.End)) {
            if (model.stuck) TextButton({ if (model.asleep == null) model.dismiss() else asking = true }) { Text(t("Hide")) }
            model.asleep?.let { TextButton({ model.asking = it }) { Text(t("Sign in")) } }
        }
        if (asking) Confirm(t("Delete it?"), t("It has not been sent. It would still go if you signed in."), t("Delete"), true, { asking = false }) { model.dismiss() }
    }
}
@Composable fun Left() = Card {
    val model = LocalModel.current; var asking by remember { mutableStateOf(false) }
    Column(Modifier.padding(12.dp)) {
        Text(t("Something here was not sent, because its sender is signed out. Sign in and it goes."))
        Row(Modifier.align(Alignment.End)) {
            TextButton({ asking = true }) { Text(t("Delete")) } // a guest can't sign in again
            TextButton({ model.asking = Model.Ask.SIGN_IN }) { Text(t("Sign in")) }
        }
    }
    if (asking) Confirm(t("Delete it?"), t("It has not been sent. It would still go if its sender signed in."), t("Delete"), true, { asking = false }) { model.forget() }
}
@Composable private fun RowScope.Action(icon: ImageVector, label: String, back: Color, front: Color, onClick: () -> Unit) =
    Column(Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Surface(Modifier.size(56.dp), RoundedCornerShape(16.dp), back, front) { Box(contentAlignment = Alignment.Center) { Icon(icon, null) } }
        Text(label, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center, maxLines = if (' ' in label) 2 else 1, autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = MaterialTheme.typography.labelMedium.fontSize))
    }

@Composable private fun Recording(walk: Walk) {
    val model = LocalModel.current
    val seconds by produceState(0L, walk.once) { while (true) { value = max(0, (System.currentTimeMillis() - walk.started) / 1000); delay(1000) } }
    var asking by rememberSaveable { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        val clock = if (seconds >= 3600) "%d:%02d:%02d".format(seconds / 3600, seconds / 60 % 60, seconds % 60) else "%d:%02d".format(seconds / 60, seconds % 60)
        for ((value, label) in listOf(clock to t("time"), km(model.meters) to t("searched"))) Column(Modifier.padding(end = 16.dp)) { Text(value, style = MaterialTheme.typography.headlineMedium, maxLines = 1, softWrap = false); Hint(label) }
        Spacer(Modifier.weight(1f))
        Button({ asking = true }, Modifier.heightIn(min = 56.dp), colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError)) { Text(t("Finish"), style = MaterialTheme.typography.titleMedium) }
    }
    val at = model.position
    // Nobody may believe that ground was searched when nothing was recorded.
    if (model.gpsProblem == null) if (at == null) Hint(t("Looking for GPS signal…"))
        else if (walk.started + seconds * 1000 - at.t > if (model.saving) 45_000 else 25_000) Text(t("No GPS signal. Move out under the open sky."), color = MaterialTheme.colorScheme.error)
        else if (at.acc > 40) Text(t("Weak GPS (±{acc} m), this doesn’t count as searched", "acc" to at.acc.toInt()), color = MaterialTheme.colorScheme.error)
        else if (model.fast != null) Surface(Modifier.fillMaxWidth(), RoundedCornerShape(16.dp), Color(0xFFFFB300), Color.Black) {
            Row(Modifier.padding(12.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Icon(Icons.Default.Speed, null)
                Column { Text(t("Too fast: {n} km/h", "n" to model.fast), style = MaterialTheme.typography.titleMedium); Text(t("Above {n} km/h the ground does not count as searched.", "n" to walk.mode.limit), style = MaterialTheme.typography.bodyMedium) }
            }
        }
        else Hint(t("Your walk is recorded even when the screen is off.") + " " + t("It counts as searched up to {n} km/h.", "n" to walk.mode.limit))
    Toggle(t("Save battery"), model.saving, if (model.saving) t("The position is measured and sent less often. It helps most to turn the screen off: recording goes on.") else null) { model.save(it) }
    Obstacles()
    if (model.gap > 1) Text(t("Recording was interrupted for {n} min. That part is not on the map.", "n" to model.gap), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
    if (asking) Confirm(t("Finish searching?"), t("Your location disappears from the map, the covered strip stays."), t("Finish"), close = { asking = false }) { model.launch { finish() } }
}

/** Nobody searches from a car. A drive is only a line, whatever was chosen. */
@Composable fun ModePicker(mode: Mode, change: (Mode) -> Unit) = Column {
    for (m in Mode.entries) if (m != Mode.car) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(m == mode, role = Role.RadioButton) { change(m) }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        RadioButton(m == mode, null)
        Icon(when (m) { Mode.foot -> Icons.AutoMirrored.Filled.DirectionsWalk; Mode.dog -> Icons.Default.Pets; Mode.bike -> Icons.AutoMirrored.Filled.DirectionsBike; Mode.car -> Icons.Default.DirectionsCar }, null)
        Text(t(m.label), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Hint(t("up to {n} km/h", "n" to m.limit))
    }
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
            val live = model.live
            if (live != null) { DangerCard(live); if (live.info.tell.isNotEmpty()) { Text(t("What to look out for"), style = MaterialTheme.typography.titleMedium); TellList(live.info.tell) } }
            if (live != null && live.held) return@Column
            ModePicker(mode) { mode = it }
            Hint(t("If you go faster, only your route is recorded. The ground does not count as searched, because nobody sees enough at that speed."))
            HorizontalDivider()
            Stepper(t("How many of you are there?"), t("One phone is enough for a group."), people) { people = it }
            Hint(t("Your position is recorded only while you are searching, also with the screen off. Others see on the map where you have looked."))
            Big(t("Start searching")) {
                val list = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                if (Build.VERSION.SDK_INT >= 33) list += Manifest.permission.POST_NOTIFICATIONS
                permission.launch(list.toTypedArray())
            }
        }
    }
}
