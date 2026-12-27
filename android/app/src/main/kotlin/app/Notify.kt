package app

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationCompat
import androidx.core.location.LocationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import core.Google
import core.post
import kotlin.coroutines.resume
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** Google's side of notifications. What they are about is decided on the server, topic by topic. */
object Push {
    /** The server says which Google project it sends with, so nothing about it is built into the app. */
    fun prepare(app: Context, g: Google) {
        val old = FirebaseApp.getApps(app).firstOrNull()
        if (old?.options?.applicationId == g.appId) return
        old?.delete()
        FirebaseApp.initializeApp(app, FirebaseOptions.Builder().setProjectId(g.projectId).setApplicationId(g.appId).setApiKey(g.apiKey).setGcmSenderId(g.senderId).build())
    }
    fun channels(context: Context) {
        val m = context.getSystemService(NotificationManager::class.java)
        m.createNotificationChannel(NotificationChannel("urgent", t("Calls for help, dangers, meeting points"), NotificationManager.IMPORTANCE_HIGH))
        m.createNotificationChannel(NotificationChannel("news", t("Notifications"), NotificationManager.IMPORTANCE_DEFAULT))
    }
    /** The address of this phone at Google, or null without Google Play services or connection. */
    suspend fun address(): String? = withTimeoutOrNull(20_000) {
        suspendCancellableCoroutine { done -> FirebaseMessaging.getInstance().token.addOnCompleteListener { if (done.isActive) done.resume(if (it.isSuccessful) it.result else null) } }
    }
    fun forget() { runCatching { FirebaseMessaging.getInstance().deleteToken() } }
    fun allowed(context: Context) = context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
}

class Messages : FirebaseMessagingService() {
    override fun onNewToken(token: String) { (application as App).model.launch { renewPush() } }
    /** Only while the app is open: otherwise the system shows it by itself. */
    override fun onMessageReceived(m: RemoteMessage) {
        val n = m.notification ?: return
        val url = m.data["url"].orEmpty(); val tag = n.tag ?: url
        val open = PendingIntent.getActivity(this, tag.hashCode(), Intent(this, MainActivity::class.java).putExtra("url", url), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val note = NotificationCompat.Builder(this, n.channelId ?: "news").setSmallIcon(R.drawable.note).setContentTitle(n.title).setContentText(n.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(n.body)).setContentIntent(open).setAutoCancel(true).build()
        getSystemService(NotificationManager::class.java).notify(tag, 0, note)
    }
}

@Serializable private data class Topic(val id: String, val on: Boolean)
@Serializable private data class Topics(val topics: List<Topic>)
private val names = mapOf("notice" to "Announcements", "mine" to "What concerns you", "safety" to "Calls for help, dangers, meeting points", "tasks" to "New areas and tasks",
    "end" to "Somebody was found, or the search is over", "chat" to "Chat messages", "reports" to "Confirmed reports", "progress" to "Progress of the search", "team" to "Work for the team")
private fun hint(id: String, role: String?) = when (id) {
    "mine" -> "Your report was confirmed, you got a role, the team lost your signal"
    "safety", "tasks" -> if (role in listOf("admin", "moderator", "family")) null else "Only near you, while you are searching"
    "end" -> if (role == "family") "Off for relatives unless you turn it on: this news should come from a person, not from a phone." else null
    "progress" -> "Somebody goes out searching, an area is done"
    "team" -> "Reports to check, offers, requests to join, lost signals"
    else -> null
}

/** Asks for the permission where the system wants it, then signs this phone up. */
@Composable private fun switcher(done: (Boolean) -> Unit): () -> Unit {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope()
    val go = { scope.launch { done(model.turnPush(true)) }; Unit }
    val ask = rememberLauncherForActivityResult(RequestPermission()) { go() } // turnPush says it when the answer was no
    return { if (Build.VERSION.SDK_INT >= 33 && !Push.allowed(context)) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else go() }
}
/** Right after the first start, as soon as the server has said that it can send any. */
@Composable fun AskForNotifications() {
    val model = LocalModel.current; val context = LocalContext.current
    val ask = rememberLauncherForActivityResult(RequestPermission()) { if (it) model.pushAllowed() }
    LaunchedEffect(model.canPush) {
        if (!model.canPush || !model.askPush()) return@LaunchedEffect
        if (Push.allowed(context)) model.pushAllowed() else if (Build.VERSION.SDK_INT >= 33) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
@Composable private fun Obstacle() {
    val model = LocalModel.current; val context = LocalContext.current
    if (!model.canPush) Row(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Icon(Icons.Default.NotificationsOff, null); Text(t("This server can’t send notifications to the app yet.")) }
    else if (model.pushOn && !Push.allowed(context)) Column {
        Text(t("Notifications are blocked. Allow them in the settings of your phone or browser."))
        TextButton({ context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }) { Text(t("Open Settings")) }
    }
}

/** What to hear about in this search. Saving also turns notifications on for this phone. */
@Composable fun Follow(role: String?, close: () -> Unit) {
    val model = LocalModel.current
    var topics by remember { mutableStateOf(emptyList<Topic>()) }; var chosen by remember { mutableStateOf(emptySet<String>()) }
    val turnOn = switcher { if (it) close() }
    LaunchedEffect(Unit) {
        model.attempt { topics = model.get<Topics>("/api/cases/${model.caseId}/follow").topics.filter { it.id in names } }
        chosen = topics.filter { it.on }.map { it.id }.toSet()
        if (chosen.isEmpty() && !model.pushOn) chosen = setOf("notice", "mine") // has not taken part yet
    }
    val off = model.canPush && !model.pushOn
    FormPage(t("Notifications"), t("Save"), close, ready = topics.isNotEmpty(), submit = {
        val ok = model.act("POST", "follow") { putJsonArray("topics") { chosen.forEach { add(it) } } }
        if (ok && off) { turnOn(); false } else ok
    }) {
        Obstacle()
        Text(t("What do you want to hear about?"), style = MaterialTheme.typography.titleMedium)
        for (x in topics) Toggle(t(names.getValue(x.id)), x.id in chosen, hint(x.id, role)?.let { t(it) }) { chosen = if (it) chosen + x.id else chosen - x.id }
    }
}

@Serializable private data class Near(val km: Int)
@Serializable private data class Mine(val nearby: Near? = null)
/** For this phone, and for searches that do not exist yet. */
@Composable fun Notifications(close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope()
    var km by remember { mutableIntStateOf(0) }; var busy by remember { mutableStateOf(false) }; var wanted by remember { mutableIntStateOf(0) }
    val turnOn = switcher { busy = false }
    LaunchedEffect(Unit) { model.attempt { km = model.get<Mine>("/api/me/push").nearby?.km ?: 0 } }
    fun save(now: Int) = scope.launch {
        busy = true
        val place = if (now > 0) here(context) else null
        if (now > 0 && place == null) model.toast = t("Location access is blocked. Allow it in Settings.")
        else if (model.attempt { model.server.post("/api/me/nearby") { if (place == null) put("km", JsonNull) else { put("km", now); put("lat", place.latitude); put("lng", place.longitude) } } }) km = now
        busy = false
    }
    val ask = rememberLauncherForActivityResult(RequestPermission()) { save(wanted) }
    Page(t("Notifications"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Obstacle()
            if (model.canPush) Toggle(t("Notifications on this device"), model.pushOn) { on -> if (!busy) { busy = true; if (on) turnOn() else scope.launch { model.turnPush(false); busy = false } } }
            Text(t("Tell me when somebody goes missing near me"), Modifier.padding(top = 16.dp), style = MaterialTheme.typography.titleMedium)
            Hint(t("Your place is stored rounded to about 5 km."))
            val ready = !busy && (model.pushOn || km > 0)
            for (n in listOf(0, 10, 25, 50, 100)) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(km == n, ready, Role.RadioButton) {
                wanted = n
                if (n == 0 || context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) save(n) else ask.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
            }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) { RadioButton(km == n, null, enabled = ready); Text(if (n == 0) t("Off") else t("Within {km} km", "km" to n)) }
        }
    }
}

/** Where the phone is, asked once. */
@SuppressLint("MissingPermission") private suspend fun here(context: Context): Location? {
    if (context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
    val m = context.getSystemService(LocationManager::class.java); val on = m.getProviders(true)
    on.mapNotNull { runCatching { m.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }?.let { return it } // rounded to 5 km anyway
    val provider = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER).firstOrNull { it in on } ?: return null
    return withTimeoutOrNull(20_000) { suspendCancellableCoroutine { done -> runCatching { LocationManagerCompat.getCurrentLocation(m, provider, null as android.os.CancellationSignal?, context.mainExecutor) { if (done.isActive) done.resume(it) } }.onFailure { done.resume(null) } } }
}
