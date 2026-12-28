package app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import core.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.put
import org.maplibre.android.geometry.LatLng

/** Against noise: who may write how much, and what the team does with too many similar reports. */

private fun wait(n: Int) = if (n == 0) t("No waiting") else if (n < 60) t("{n} seconds", "n" to n) else t("{n} minutes", "n" to n / 60)

@Composable fun RulesForm(live: Live, close: () -> Unit) {
    val model = LocalModel.current; val old = remember { live.rules ?: Rules() }
    var team by remember { mutableStateOf(old.team) }; var slow by remember { mutableIntStateOf(old.slow) }; var reports by remember { mutableIntStateOf(old.reports) }
    FormPage(t("Chat and reports"), t("Save"), close, submit = { model.act("POST", "rules") { if (live.chats) { put("team", team); put("slow", slow) }; put("reports", reports) } }) {
        if (live.chats) {
            Choice(t("Who writes in the common chat"), listOf("false" to "Everyone", "true" to "Only the team"), "$team") { team = it == "true" }
            Choice(t("Between two messages of the same person"), listOf(0, 30, 60, 300, 900).map { "$it" to wait(it) }, "$slow") { slow = it.toInt() }
        }
        Choice(t("Reports from one person in an hour"), listOf(0, 1, 3, 10).map { "$it" to if (it == 0) t("No limit") else "$it" }, "$reports") { reports = it.toInt() }
        Hint(t("Calls for help and “found” always get through."))
    }
}

/** Somebody who writes too much: for how long they may not. "" leaves it as it is. */
@Composable fun MuteForm(live: Live, user: String, name: String, close: () -> Unit) {
    val model = LocalModel.current; val now = remember { live.muted(user, { it.chat }) to live.muted(user, { it.pins }) }
    var chat by remember { mutableStateOf(if (now.first != null) "" else "0") }; var pins by remember { mutableStateOf(if (now.second != null) "" else "0") }
    fun all(until: Double?) = listOfNotNull(until?.let { "" to t("Muted until {when}", "when" to time(it)) }, "0" to "Allowed", "1" to "Not for an hour", "24" to "Not for a day", "168" to "Not for a week")
    AlertDialog(close, title = { Text(who(name)) }, text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Choice(t("Common chat"), all(now.first), chat) { chat = it }
        Choice(t("Reports"), all(now.second), pins) { pins = it }
        Hint(t("Calls for help and “found” always get through. They see that they are muted, and until when."))
    } }, dismissButton = { TextButton(close) { Text(t("Cancel")) } }, confirmButton = { TextButton({
        val c = chat.toIntOrNull()?.takeIf { it > 0 || now.first != null }; val p = pins.toIntOrNull()?.takeIf { it > 0 || now.second != null }
        if (c == null && p == null) close() else model.launch { if (act("POST", "mutes") { put("user_id", user); if (c != null) put("chat", c); if (p != null) put("pins", p) }) close() }
    }) { Text(t("Save")) } })
}

@Serializable private data class Deleted(val messages: Int = 0, val pins: Int = 0, val grounds: Int = 0)
@Composable fun DeletePosts(user: String, name: String, close: () -> Unit) {
    val model = LocalModel.current
    Confirm(t("Delete all they wrote?"), t("Every message of {name} in the common chat, and every report the team has not confirmed. Calls for help and “found” stay. This can’t be undone.", "name" to who(name)), t("Delete"), true, close) {
        model.launch { val id = caseId; attempt { val d = decode<Deleted>(server.post("/api/cases/$id/people/$user/posts", "DELETE")); toast = t("Deleted: {n}", "n" to d.messages + d.pins + d.grounds) } }
    }
}

/** The message the team wants everybody to see, above the common chat. */
@Composable fun PinnedMessage(m: Rules.Pinned, staff: Boolean, look: (LatLng) -> Unit) {
    val model = LocalModel.current; var whole by remember(m.id) { mutableStateOf(false) }; val lat = m.lat; val lng = m.lng
    Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.clickable { if (m.text.isNullOrEmpty() && lat != null && lng != null) look(LatLng(lat, lng)) else whole = !whole }.padding(start = 16.dp, top = 6.dp, bottom = 6.dp, end = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(Icons.Default.PushPin, null)
            Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                Text(who(m.author.orEmpty()), style = MaterialTheme.typography.labelLarge)
                Text(m.text?.ifEmpty { null } ?: t(if (m.photo != null) "Photo" else "I am here"), maxLines = if (whole) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis)
                if (whole) Photo(m.photo)
            }
            if (staff) IconButton({ model.launch { act("POST", "rules") { put("pinned", JsonNull) } } }) { Icon(Icons.Default.Close, t("Unpin")) }
        }
    }
}

/** Stands where the field for writing would be, and says why there is none. */
@Composable fun Silenced(live: Live, until: Double?) {
    val model = LocalModel.current
    Column(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Text(if (live.rules?.team == true) t("Only the team writes here now.") else t("The team stopped your messages until {when}.", "when" to time(until ?: 0.0)), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        val me = model.me?.id
        if (live.can.direct && me != null) FilledTonalButton({ model.wish = Model.Wish.Talk(me) }) { Icon(Icons.Default.Forum, null); Spacer(Modifier.width(8.dp)); Text(t("Write to the team")) }
    }
}

fun ids(all: Collection<String>) = buildJsonArray { for (x in all) add(JsonPrimitive(x)) }

/** Which of the similar reports stays on the map: first the ones that tell the most. */
@Composable fun MergeForm(pins: List<Pin>, close: () -> Unit, done: () -> Unit) {
    val model = LocalModel.current
    AlertDialog(close, title = { Text(t("Which one should stay?")) }, text = { Column {
        Hint(t("The others disappear from the map, and you find them in this one. You can separate them again."))
        LazyColumn { items(pins.sortedWith(compareByDescending<Pin> { it.photo != null }.thenByDescending { it.text?.length ?: 0 }), { it.id }) { p ->
            PinLine(p, Modifier.clickable { model.launch { if (act("POST", "pins/merge") { put("ids", ids(pins.map { it.id })); put("into", p.id) }) { close(); done() } } })
        } }
    } }, confirmButton = {}, dismissButton = { TextButton(close) { Text(t("Cancel")) } })
}
