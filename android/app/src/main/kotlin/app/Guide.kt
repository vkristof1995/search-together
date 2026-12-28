package app

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.unit.dp

private class Step(val id: String, val icon: ImageVector, val title: String, val text: String)
private val search = listOf(
    Step("", Icons.AutoMirrored.Filled.DirectionsWalk, "Search with the phone in your pocket", "Press the big button when you set off. The map shows where you have been, so nobody walks there twice."),
    Step("", Icons.Default.PhotoCamera, "Seen or found something?", "Send a report with a photo. Leave everything where it is."),
    Step("", Icons.Default.Sos, "Found the person, or somebody is in danger?", "Call 112 first, then tell the team in the app."),
    Step("", Icons.Default.PanTool, "The team may ask you", "If you offer help, they can ask you to go somewhere. You decide every time."),
    Step("", Icons.Default.Notifications, "Everything important is behind the bell", "Announcements, requests and messages."),
    Step("", Icons.Default.WifiOff, "No signal? Just go on", "Your phone keeps everything and sends it later."),
)
private val lead = listOf(
    Step("reports", Icons.Default.Verified, "Check the reports", "Confirm what is true and rule out the rest, so that searchers only see what helps."),
    Step("area", Icons.Default.Draw, "Say where to search", "Draw areas on the map. Searchers take them, and you see how much is covered."),
    Step("call", Icons.Default.PersonPinCircle, "Ask for what is needed", "Show the place and what is needed. The app asks the nearest people by itself."),
    Step("people", Icons.Default.Groups, "Know your people", "Call or write to anyone, approve volunteers, and ban who does harm."),
    Step("notice", Icons.Default.Campaign, "Tell everybody", "An announcement reaches every searcher at once."),
    Step("messages", Icons.Default.Forum, "Talk to the team", "The team has its own chat, and private conversations with helpers."),
    Step("layers", Icons.Default.Layers, "Read the map", "Choose what the map shows: covered ground, people, reports, areas."),
    Step("privacy", Icons.Default.Visibility, "Decide who sees what", "Admins only. Private details can stay with the team."),
)
/** What the app can do, on one page. It opens by itself the first time and stays in the profile.
 * The team's one is also the description of a moderator's task, and every line of it opens the thing it is about. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Guide(first: Boolean, close: () -> Unit, both: Boolean = true, admin: Boolean = false, start: ((String) -> Unit)? = null) {
    val saved = LocalContext.current.getSharedPreferences("settings", Context.MODE_PRIVATE)
    var team by rememberSaveable { mutableStateOf(first) }; var tried by remember { mutableStateOf(saved.getStringSet("tried", null).orEmpty().toSet()) }
    Page(t(if (team) "The team’s work" else "How to search"), close, bottom = { Surface { Box(Modifier.navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp)) { Big(t("Got it"), onClick = close) } } }) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            if (both) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                SegmentedButton(!team, { team = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text(t("Searchers")) }
                SegmentedButton(team, { team = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text(t("Team")) }
            }
            Text(t(if (team) "You keep the search in order: check what comes in, decide where to look, and send people where they are needed." else "You can start in half a minute. This is all you need to know."), style = MaterialTheme.typography.titleMedium)
            if (team && start != null) Hint(t("Tap a line to try it. Nothing is sent until you save."))
            Panel { for (s in if (team) lead.filter { admin || start == null || it.id != "privacy" } else search) {
                val open = start?.takeIf { team }; val done = s.id in tried
                Item({ Text(t(s.title), style = MaterialTheme.typography.titleMedium) }, if (open == null) Modifier else Modifier.clickable { tried = tried + s.id; saved.edit().putStringSet("tried", tried).apply(); open(s.id) },
                    supportingContent = { Text(t(s.text)) }, leadingContent = { Icon(s.icon, null, tint = MaterialTheme.colorScheme.primary) },
                    trailingContent = if (open == null) null else ({ if (done) Icon(Icons.Default.CheckCircle, t("Done"), tint = colorResource(R.color.green)) else Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null) }))
            } }
        }
    }
}
