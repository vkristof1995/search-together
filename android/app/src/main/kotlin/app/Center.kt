package app

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import kotlinx.coroutines.launch
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** The bell, with the number of what is new. */
@Composable fun Bell() {
    val n = LocalModel.current.unread.all
    BadgedBox({ if (n > 0) Badge { Text(if (n > 99) "99+" else "$n") } }) { Icon(if (n > 0) Icons.Default.NotificationsActive else Icons.Default.NotificationsNone, t("Notifications") + if (n > 0) ", " + t("{n} new", "n" to n) else "") }
}

private val icons = mapOf("notice" to Icons.Default.Campaign, "mine" to Icons.Default.PersonPinCircle, "safety" to Icons.Default.Warning, "tasks" to Icons.Default.Checklist, "end" to Icons.Default.Favorite, "chat" to Icons.AutoMirrored.Filled.Chat,
    "reports" to Icons.Default.Place, "progress" to Icons.AutoMirrored.Filled.DirectionsWalk, "team" to Icons.Default.ManageAccounts, "nearby" to Icons.Default.NearMe, "site" to Icons.Default.Public)
private val said = mapOf("sent" to "waiting for an answer", "accepted" to "on the way", "declined" to "can’t go", "missed" to "no answer", "done" to "done", "gone" to "called off")

/** Everything important in one place, also for who has notifications turned off. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Center(close: () -> Unit, look: (LatLng) -> Unit = {}) {
    val model = LocalModel.current; val live = model.live; val scope = rememberCoroutineScope()
    var messages by rememberSaveable { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    var room by rememberSaveable { mutableStateOf<String?>(null) } // "chat", "staff", "new", "topics" or a private conversation
    var new by remember { mutableStateOf(emptySet<String>()) } // what was unread when the list was opened
    LaunchedEffect(Unit) { model.readNotices(); if (model.unread.notices == 0 && model.unread.messages > 0) messages = true }
    LaunchedEffect(messages, model.notices.firstOrNull()?.id) { if (!messages) { new = new + model.notices.filter { !it.read }.map { it.id }; model.sawNotices() } }
    val back = { room = null }
    when (val r = room) {
        null -> {}
        "topics" -> return if (live != null) Follow(live.role, back) else Notifications(back)
        "chat", "staff" -> if (live != null) return Page(t(if (r == "staff") "Team" else "Chat"), back) { ChatView(live, Modifier.padding(it), r == "staff") { at -> close(); look(at) } }
        else -> if (live != null) return TalkPage(live, r.takeIf { it != "new" }, back)
    }
    Page(t(if (messages) "Messages" else "Notifications"), close, actions = { IconButton({ room = "topics" }) { Icon(Icons.Default.Settings, t("What do you want to hear about?")) } }) { padding ->
        Column(Modifier.fillMaxSize().padding(top = padding.calculateTopPadding())) {
            PrimaryTabRow(if (messages) 1 else 0) {
                Tab(!messages, { messages = false }, text = { Counted("Notifications", model.unread.notices) })
                Tab(messages, { messages = true }, text = { Counted("Messages", model.unread.messages) })
            }
            PullToRefreshBox(busy, { scope.launch { busy = true; model.readNotices(); busy = false } }, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 8.dp, bottom = padding.calculateBottomPadding() + 16.dp)) {
                    if (!messages) {
                        items(model.notices, { it.id }) { n -> Note(n, n.id in new) {
                            val id = n.case ?: return@Note
                            close()
                            if (model.caseId == id || model.visit(id)) model.wish = n.pin?.let { Model.Wish.Report(it) }
                        } }
                        if (model.notices.isEmpty()) item { Empty("Nothing here yet") }
                    } else {
                        val others = model.talks.filter { it.case != live?.info?.id }
                        if (live != null) {
                            item { Heading(live.info.name) }
                            if (live.can.chat) item { Room(Icons.Default.Groups, t("Everyone"), live.messages.lastOrNull { !it.staff }, live.news(false)) { room = "chat" } }
                            if (live.can.chat && live.staff) item { Room(Icons.Default.ManageAccounts, t("Team"), live.messages.lastOrNull { it.staff }, live.news(true)) { room = "staff" } }
                            if (!live.staff && live.can.direct && live.direct.isEmpty()) item { Go(t("Write to the team"), Icons.Default.Edit) { room = "new" } }
                            items(live.talks, { it.with }) { x -> TalkRow(x, if (live.staff) who(x.name) else t("Team"), null) { room = x.with } }
                        } else if (others.isEmpty()) item { Empty("No messages yet") }
                        if (others.isNotEmpty() && live != null) item { Heading(t("Other searches")) }
                        items(others, { it.case + it.with }) { x -> TalkRow(x, who(x.name), x.case_name) { close(); if (model.visit(x.case)) model.wish = Model.Wish.Talk(x.with) } }
                    }
                }
            }
        }
    }
}
@Composable private fun Counted(name: String, n: Int) = Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Text(t(name)); if (n > 0) Badge { Text("$n") } }
@Composable private fun Empty(text: String) = Text(t(text), Modifier.fillMaxWidth().padding(48.dp), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
@Composable private fun Dot() { val label = t("New"); Box(Modifier.size(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary).semantics { contentDescription = label }) }
private fun weight(new: Boolean) = if (new) FontWeight.Bold else null

@Composable private fun Note(n: Notice, new: Boolean, open: () -> Unit) {
    val model = LocalModel.current; var busy by remember { mutableStateOf(false) }
    fun answer(status: String) { busy = true; model.launch { reply(n, status); busy = false } }
    Column {
        Item({ Text(n.title, fontWeight = weight(new)) }, Modifier.clickable(n.case != null, onClick = open),
            supportingContent = { Column { Text(n.text); Text(time(n.t) + (said[n.status]?.let { " · " + t(it) } ?: ""), style = MaterialTheme.typography.bodySmall) } },
            leadingContent = { Icon(icons[n.topic] ?: Icons.Default.Notifications, null, tint = if (n.urgent) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary) },
            trailingContent = if (new) ({ Dot() }) else null)
        if (n.status == "sent") Row(Modifier.padding(start = 56.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
            Button({ answer("accepted") }, enabled = !busy) { Text(t(if (n.others > 0) "I’m going too" else "I’m going")) }
            OutlinedButton({ answer("declined") }, enabled = !busy) { Text(t("I can’t")) }
        }
    }
}
@Composable private fun Room(icon: ImageVector, name: String, last: Message?, new: Boolean, open: () -> Unit) =
    Item({ Text(name, fontWeight = weight(new)) }, Modifier.clickable(onClick = open), supportingContent = last?.let { { Line(who(it.author) + ": " + it.text.ifEmpty { t("Photo") }) } },
        leadingContent = { Box(Modifier.size(40.dp), Alignment.Center) { Icon(icon, null, tint = MaterialTheme.colorScheme.primary) } }, trailingContent = if (new) ({ Dot() }) else null)
@Composable private fun TalkRow(x: Talk, name: String, case: String?, open: () -> Unit) =
    Item({ Text(name, fontWeight = weight(x.unread > 0)) }, Modifier.clickable(onClick = open), overlineContent = case?.let { { Text(it) } }, supportingContent = { Line(x.text) }, leadingContent = { Face(x.avatar, 40.dp) },
        trailingContent = { Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) { Text(time(x.t)); if (x.unread > 0) Badge { Text("${x.unread}") } } })
@Composable private fun Line(text: String) = Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis)

/** A private conversation between the team and one helper. `with` null: a helper who has not written to the team before. */
@Composable fun TalkPage(live: Live, with: String?, close: () -> Unit) {
    val model = LocalModel.current
    val list = live.direct.filter { with == null || it.with == with }; val id = with ?: list.lastOrNull()?.with
    val name = who(list.lastOrNull()?.name ?: live.offers.firstOrNull { it.with == with }?.name ?: live.needs.flatMap { it.people }.firstOrNull { it.with == with }?.name)
    DisposableEffect(id) { model.talking = id; onDispose { model.talking = null } }
    LaunchedEffect(list.lastOrNull()?.id) { list.lastOrNull()?.let { model.saw(it.with, it.t) } }
    Page(if (live.staff) name else t("Team"), close) { padding ->
        Column(Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize()) {
            val state = rememberLazyListState()
            LaunchedEffect(list.size) { state.animateScrollToItem(0) }
            LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp), state, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
                items(list.asReversed(), { it.id }) { Said(it, live.staff) }
                item { Hint(if (live.staff) t("Only the team and {name} can see this", "name" to name) else t("Only you and the team can see this"), Modifier.fillMaxWidth().padding(16.dp).wrapContentWidth()) }
            }
            Row(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Say { x -> model.launch { write(x, with) } } }
        }
    }
}
@OptIn(ExperimentalFoundationApi::class)
@Composable private fun Said(m: Direct, staff: Boolean) {
    val model = LocalModel.current; val context = LocalContext.current; val c = MaterialTheme.colorScheme; var menu by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth(), if (m.team == staff) Alignment.CenterEnd else Alignment.CenterStart) {
        Surface(Modifier.widthIn(max = 320.dp).clip(RoundedCornerShape(20.dp)).combinedClickable(onLongClickLabel = t("Copy text"), onLongClick = { menu = true }) {}, color = if (m.mine) c.primaryContainer else c.surfaceContainerHigh) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(2.dp)) {
                if (!m.mine) Text(who(m.author) + if (m.team) " · " + t("Team") else "", style = MaterialTheme.typography.labelLarge, color = if (m.team) c.primary else c.onSurfaceVariant)
                Text(m.text)
                Text(time(m.t), style = MaterialTheme.typography.labelSmall, color = c.onSurfaceVariant)
            }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text(t("Copy text")) }, { menu = false; copy(context, m.text) }, leadingIcon = { Icon(Icons.Default.ContentCopy, null) })
                if (m.mine || staff) DropdownMenuItem({ Text(t("Delete message")) }, { menu = false; model.launch { act("DELETE", "direct/${m.id}") } }, leadingIcon = { Icon(Icons.Default.Delete, null) })
            }
        }
    }
}
/** Where a message is written, with its button. */
@Composable fun RowScope.Say(send: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    OutlinedTextField(text, { text = it }, Modifier.weight(1f), placeholder = { Text(t("Message")) }, maxLines = 5, shape = RoundedCornerShape(28.dp))
    FilledIconButton({ val x = text; text = ""; send(x) }, Modifier.size(48.dp), enabled = text.isNotBlank()) { Icon(Icons.AutoMirrored.Filled.Send, t("Send")) }
}
