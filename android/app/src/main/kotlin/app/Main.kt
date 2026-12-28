package app

import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import android.view.Menu
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import core.Summary
import core.says
import kotlinx.coroutines.launch

val LocalModel = staticCompositionLocalOf<Model> { error("no model") }

class MainActivity : ComponentActivity() {
    private val model get() = (application as App).model

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        loadTexts(this) // the language may have changed since the process started
        if (state == null) link(intent) else state.getString("search")?.let { if (model.caseId == null) model.open(it) } // the system had ended the app, for example while the camera was open
        setContent { CompositionLocalProvider(LocalModel provides model) { Theme { Root(); AskForNotifications(); AskForNear(); AskForPlace(); AskToStay() } } }
    }
    /** The phone turns dark at sunset: the map, a chosen photo and everything else that is open stay. */
    override fun onConfigurationChanged(now: Configuration) { super.onConfigurationChanged(now); enableEdgeToEdge() }
    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putString("search", model.caseId) }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); link(intent) }
    /** From a link, or from a notification that was tapped. */
    private fun link(i: Intent) { (i.data ?: i.getStringExtra("url")?.takeIf { it.startsWith("/") }?.let(Uri::parse)?.let { u -> i.getStringExtra("with")?.let { u.buildUpon().appendQueryParameter("with", it).build() } ?: u })?.let(model::opened) }
    // A link or a notification can put a new window in place of the old one, and the old one stops after the new one has started.
    override fun onStart() { super.onStart(); shown++; model.active(true) }
    override fun onStop() { if (--shown == 0 && !isChangingConfigurations) model.active(false); super.onStop() }
    private companion object { var shown = 0 }

    /** Ctrl and a letter, for a tablet with a keyboard. */
    override fun onKeyShortcut(code: Int, event: KeyEvent): Boolean = (event.isCtrlPressed && model.keys(code)) || super.onKeyShortcut(code, event)
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        data += KeyboardShortcutGroup(t("Search Together"), shortcuts.map { (code, name) -> KeyboardShortcutInfo(t(name), code, KeyEvent.META_CTRL_ON) })
    }
}
val shortcuts = listOf(KeyEvent.KEYCODE_D to "Mark an area", KeyEvent.KEYCODE_I to "Invite", KeyEvent.KEYCODE_E to "Edit details", KeyEvent.KEYCODE_J to "Chat", KeyEvent.KEYCODE_K to "Satellite", KeyEvent.KEYCODE_L to "On map")

/** The phone's own colours where the system has them. */
@Composable private fun Theme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme(); val context = LocalContext.current
    MaterialTheme(when {
        Build.VERSION.SDK_INT >= 31 -> if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        dark -> darkColorScheme()
        else -> lightColorScheme()
    }) { Surface(Modifier.fillMaxSize(), content = content) }
}

@Composable private fun Root() {
    val model = LocalModel.current
    val bar = remember { SnackbarHostState() }
    LaunchedEffect(model.toast) { model.toast?.let { bar.showSnackbar(it, duration = SnackbarDuration.Long); if (model.toast == it) model.toast = null } }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    val close = { page = null }; val answered = { model.asking = null }
    Box(Modifier.fillMaxSize()) {
        // A screen reader must not wander into what a page covers.
        Box(if (page == null && model.asking in listOf(null, Model.Ask.TERMS)) Modifier else Modifier.clearAndSetSemantics {}) { if (model.caseId == null) Home { page = it } else key(model.caseId) { Search() } }
        when (page) { "profile" -> Profile(close); "center" -> Center(close); "improve" -> Improve(close); "new" -> CaseForm(null, close) }
        when (model.asking) {
            Model.Ask.JOIN -> Join(answered)
            Model.Ask.TERMS -> Terms(answered)
            Model.Ask.REGISTER -> Account(true, answered, answered, t("Create an account first, then the invitation is used by itself."))
            Model.Ask.START -> Account(true, answered, { answered(); page = "new" }, t("Whoever starts a search is responsible for it, so it needs an account."), police = true)
            Model.Ask.SIGN_IN -> Account(false, answered, answered)
            Model.Ask.RESET -> Secret("reset", answered)
            null -> {}
        }
        model.offer?.let { o -> Confirm(o.title, o.text, o.button, close = { model.offer = null }) { model.accept(o) } }
        SnackbarHost(bar, Modifier.align(Alignment.BottomCenter).safeDrawingPadding())
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Home(open: (String) -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var words by remember { mutableStateOf("") }; var all by remember { mutableStateOf(false) }
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val whole: LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
    Scaffold(Modifier.nestedScroll(scroll.nestedScrollConnection), topBar = {
        LargeTopAppBar({ Text(t("Search Together")) }, actions = { IconButton({ if (model.joined) open("center") else model.asking = Model.Ask.JOIN }) { Bell() }; IconButton({ open("profile") }) { Icon(Icons.Outlined.AccountCircle, t("Profile")) } }, scrollBehavior = scroll)
    }, floatingActionButton = {
        ExtendedFloatingActionButton({ Text(t("Someone is missing")) }, { Icon(Icons.Default.Add, t("Someone is missing")) }, { if (model.me?.email != null || model.me?.admin == true) open("new") else model.asking = Model.Ask.START })
    }) { padding ->
        PullToRefreshBox(busy, { scope.launch { busy = true; model.refresh(); busy = false } }, Modifier.fillMaxSize().padding(top = padding.calculateTopPadding())) {
            LazyVerticalGrid(GridCells.Adaptive(360.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = padding.calculateBottomPadding() + 96.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!model.online) item(span = whole) { Panel { Item({ Text(t("Can’t reach the server")) }, supportingContent = { Text(t("The app keeps trying by itself.") + if (model.list.isEmpty()) "" else "\n" + t("Your phone saved this list earlier.")) }, leadingContent = { Icon(Icons.Default.WifiOff, null, tint = MaterialTheme.colorScheme.error) }, trailingContent = { FilledTonalButton({ scope.launch { busy = true; model.refresh(); busy = false } }) { Text(t("Try again")) } }) } }
                if (model.unheard) item(span = whole) { Unheard() }
                if (model.left) item(span = whole) { Left() }
                if (!model.loaded) item(span = whole) { Box(Modifier.fillMaxWidth().padding(48.dp), Alignment.Center) { CircularProgressIndicator() } }
                items(model.way.keys.sorted(), { "way$it" }, { GridItemSpan(maxLineSpan) }) { OnTheWay(it) }
                items((model.ready - model.way.keys).sorted(), { "duty$it" }, { GridItemSpan(maxLineSpan) }) { id -> Available(id, model.list.firstOrNull { it.id == id }?.let { t("You are available in the search for {name}", "name" to it.name) } ?: t("You are available")) }
                model.found?.let { n -> item(span = whole) { Panel { Item({ Text(t("People found so far: {n}", "n" to n), style = MaterialTheme.typography.titleMedium) }, leadingContent = { Icon(Icons.Default.Favorite, null, tint = androidx.compose.ui.res.colorResource(R.color.green)) }) } } }
                if (model.list.size > 10) item("words", span = whole) { Field(words, { words = it }, t("Find by name or place"), icon = Icons.Default.Search) }
                items(model.list.filter { it.status == "active" && says(words, it.name, it.seen_place) }, { it.id }) { c -> Panel { Entry(c) } }
                if (Telemetry.offered && !Telemetry.asked) item(span = whole) { AskToImprove { open("improve") } }
                val closed = model.list.filter { it.status != "active" && it.deleted_t == null && says(words, it.name) }; val short = !all && closed.size > 7
                if (closed.isNotEmpty()) item(span = whole) { Heading(t("Closed")) }
                if (short) item("all", span = whole) { TextButton({ all = true }) { Text(t("Show all {n}", "n" to closed.size)) } }
                items(if (short) closed.take(5) else closed, { it.id }) { c -> Panel { Item({ Text(c.name) }, Modifier.clickable { model.open(c.id) }, leadingContent = { Face(c.photo, 40.dp) }, trailingContent = { Text(t(if (c.status == "found") "Found" else "Closed")) }) } }
                val gone = model.list.filter { it.deleted_t != null }
                if (gone.isNotEmpty()) item(span = whole) { Heading(t("Deleted, can be restored")) }
                items(gone, { it.id }) { c -> Panel { Item({ Text(c.name) }, trailingContent = { OutlinedButton({ model.launch { attempt { server.send("POST", "/api/cases/${c.id}/restore") }; refresh() } }) { Text(t("Restore")) } }) } }
                item(span = whole) {
                    Column(Modifier.padding(top = 8.dp).wrapContentWidth(Alignment.Start).widthIn(max = 480.dp), Arrangement.spacedBy(8.dp)) {
                        Emergency()
                        Text(t("Don’t wait. This site supports the police search, it doesn’t replace it."), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}
@Composable private fun Entry(c: Summary) {
    val model = LocalModel.current
    Item(
        { Text(c.name + (c.age?.let { ", $it" } ?: ""), style = MaterialTheme.typography.titleMedium) },
        Modifier.clickable { model.open(c.id) },
        supportingContent = { Column { Text(t("Last seen {when}", "when" to time(c.seen_at)) + if (c.seen_place.isEmpty()) "" else "\n" + c.seen_place); if (c.listed == false) Text(t("Waiting for approval"), color = MaterialTheme.colorScheme.tertiary) } },
        leadingContent = { Face(c.photo, 72.dp) },
        trailingContent = if (c.live > 0) ({ Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.tertiaryContainer) { Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { Icon(Icons.AutoMirrored.Filled.DirectionsWalk, t("Searching"), Modifier.size(18.dp)); Text("${c.live}", style = MaterialTheme.typography.labelLarge) } } }) else null,
    )
}
