package app

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/**
 * Many phones end apps when the screen is off, whatever Android promises (dontkillmyapp.com). Four things stand against that:
 * the exemption from battery saving, the maker's own settings, somebody who looks after the recording (Watch), and a warning when it has ended anyway.
 */
object Steady {
    private val maker = Build.MANUFACTURER.lowercase()
    /** The maker's own pages where apps are kept from running, the newest first. No maker documents them, so each may be missing. */
    private val pages: List<Pair<String, String>> = when (maker) {
        "xiaomi", "redmi", "poco", "blackshark" -> listOf("com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity")
        "huawei" -> listOf("com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity", "com.huawei.systemmanager" to "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity")
        "honor" -> listOf("com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity", "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity")
        "oppo", "realme", "oneplus" -> listOf("com.oplus.safecenter" to "com.oplus.safecenter.startupapp.view.StartupAppListActivity", "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
            "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity", "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
            "com.oneplus.security" to "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")
        "vivo", "iqoo" -> listOf("com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity", "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager")
        "samsung" -> listOf("com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity", "com.samsung.android.lool" to "com.samsung.android.sm.ui.battery.BatteryActivity")
        "asus" -> listOf("com.asus.mobilemanager" to "com.asus.mobilemanager.autostart.AutoStartActivity", "com.asus.mobilemanager" to "com.asus.mobilemanager.powersaver.PowerSaverSettings")
        else -> emptyList()
    }
    /** Phones that are known to end apps by their own rules, on top of Android's. */
    val strict = pages.isNotEmpty() || maker in listOf("meizu", "tecno", "infinix", "itel", "wiko", "lenovo", "zte", "nubia", "ulefone", "doogee", "blackview", "oukitel", "cubot")
    /** What to look for on that page. */
    val advice = when (maker) {
        "samsung" -> "Add this app to the ones that never sleep."
        "huawei", "honor" -> "Set this app to be managed by hand, and turn on everything that appears."
        else -> "Allow this app to start by itself and to run in the background."
    }
    fun free(c: Context) = c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)
    /** The person, or the phone, has forbidden the background altogether. */
    fun barred(c: Context) = c.getSystemService(ActivityManager::class.java).isBackgroundRestricted
    /** Power saving of this phone turns GPS off together with the screen. */
    fun blind(c: Context) = c.getSystemService(PowerManager::class.java).let { it.isPowerSaveMode && it.locationPowerSaveMode in listOf(PowerManager.LOCATION_MODE_GPS_DISABLED_WHEN_SCREEN_OFF, PowerManager.LOCATION_MODE_ALL_DISABLED_WHEN_SCREEN_OFF) }

    private fun open(c: Context, vararg ways: Intent) { for (i in ways) try { c.startActivity(i); return } catch (_: ActivityNotFoundException) {} catch (_: SecurityException) {} }
    private fun own(c: Context) = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", c.packageName, null))
    /** One question by the system. Google allows it to apps that keep people safe. */
    @SuppressLint("BatteryLife") fun ask(c: Context) = open(c, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", c.packageName, null)), Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), own(c))
    fun page(c: Context) = open(c, *pages.map { (p, a) -> Intent().setComponent(ComponentName(p, a)) }.toTypedArray(), own(c))
    /** Xiaomi has a second list, with its own limits for every app. */
    val second = maker in listOf("xiaomi", "redmi", "poco", "blackshark")
    fun limits(c: Context) = open(c, Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity")).putExtra("package_name", c.packageName).putExtra("package_label", c.getString(R.string.app)), own(c))
    fun details(c: Context) = open(c, own(c))
    fun saver(c: Context) = open(c, Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS), Intent(Settings.ACTION_SETTINGS))
}

/**
 * Looks every few minutes whether the recording still runs. The alarm is kept by the system, so it also comes when the phone has ended the app.
 * From the background Android lets nobody start following the place again, so then the person has to know, at once.
 */
class Watch : BroadcastReceiver() {
    override fun onReceive(context: Context, i: Intent) {
        val model = (context.applicationContext as App).model; val end = goAsync()
        model.launch {
            delay(1500) // after a fresh start: until the walk has been read, or was found to be over
            Walking.now?.look()
            if (model.care != null) { if (Walking.now == null) ended(context, model); arm(context) }
            end.finish()
        }
    }
    companion object {
        fun arm(c: Context, ms: Long = 3 * 60_000) = c.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, PendingIntent.getBroadcast(c, 0, Intent(c, Watch::class.java), PendingIntent.FLAG_IMMUTABLE))
        fun ended(c: Context, model: Model) = if (model.care == Model.Care.WALK) say(c, "Recording has stopped", "Your phone has stopped the app. Tap here to go on.") else say(c, "The team can’t see where you are", "Your phone has stopped the app. Tap here to go on.")
        fun say(c: Context, title: String, text: String) = Push.show(c, "ended", t(title), t(text), "", "urgent") { setOnlyAlertOnce(true) }
        fun clear(c: Context) = c.getSystemService(NotificationManager::class.java).cancel("ended", 0)
    }
}

/** The system's question, once, right after somebody has started something that has to go on with the screen off. */
@Composable fun AskToStay() {
    val model = LocalModel.current; val context = LocalContext.current; val care = model.care
    LaunchedEffect(care == null, care == Model.Care.WALK) { if (care != null && !Steady.free(context) && model.askStay()) Steady.ask(context) }
}

/** During a walk: what could stop it, and how to prevent that. */
@Composable fun Obstacles() {
    val model = LocalModel.current; val context = LocalContext.current; var open by remember { mutableStateOf(false) }
    val now by produceState(Triple(true, false, false)) { while (true) { value = Triple(Steady.free(context), Steady.barred(context), Steady.blind(context)); delay(3000) } }
    val (free, barred, blind) = now
    if (blind) Notice(t("Power saving turns GPS off together with the screen on this phone. Turn it off, or leave the screen on."), t("Open Settings"), true) { Steady.saver(context) }
    if (barred || !free || (Steady.strict && !model.steady)) Notice(t(if (barred || !free || model.cut) "This phone may stop recording when the screen is off." else "Phones of this make often stop apps when the screen is off. Set it up once, so that your walk is not cut."), t("Prevent it"), barred || model.cut) { open = true }
    if (open) Setup(free && !barred) { open = false }
}
@Composable private fun Notice(text: String, button: String, bad: Boolean, act: () -> Unit) =
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(if (bad) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer)) {
        Column(Modifier.padding(start = 12.dp, top = 12.dp, end = 12.dp)) { Text(text); TextButton(act, Modifier.align(Alignment.End)) { Text(button) } }
    }

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Setup(free: Boolean, close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(16.dp)) {
            Text(t("Keep recording with the screen off"), style = MaterialTheme.typography.headlineSmall)
            Step(t("Battery"), t("Let the app run without limits."), free) { if (Steady.barred(context)) Steady.details(context) else Steady.ask(context) }
            if (Steady.strict) Step(t("Running in the background"), t(Steady.advice)) { Steady.page(context) }
            if (Steady.second) Step(t("Battery saving of this app"), t("Choose the one without restrictions.")) { Steady.limits(context) }
            if (Steady.strict) Step(t("Recent apps"), t("Lock this app in the list of recent apps, by pulling it down or holding it. Then cleaning up leaves it alone."))
            Hint(t("If your phone stops the app anyway, you get a notification, and one tap goes on."))
            Big(t("Done")) { model.setUp(); close() }
        }
    }
}
@Composable private fun Step(title: String, text: String, done: Boolean = false, act: (() -> Unit)? = null) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) { Text(title, style = MaterialTheme.typography.titleMedium); Hint(text) }
    if (done) Icon(Icons.Default.CheckCircle, t("Done"), tint = MaterialTheme.colorScheme.primary) else if (act != null) FilledTonalButton(act) { Text(t("Set up")) }
}
