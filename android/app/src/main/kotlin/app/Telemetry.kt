package app

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.google.firebase.components.ComponentRegistrar
import com.google.firebase.crashlytics.FirebaseCrashlytics

/** Firebase asks this class at every start what to load. Before a yes to crash reports the answer is nothing, so nothing is stored on the phone either. */
class Consented : ComponentRegistrar {
    override fun getComponents() = if (!Telemetry.crashes) emptyList() else listOf("crashlytics.CrashlyticsRegistrar", "sessions.FirebaseSessionsRegistrar")
        .flatMap { (Class.forName("com.google.firebase.$it").getDeclaredConstructor().newInstance() as ComponentRegistrar).components } // by name, as Firebase does it: one of them is internal
}
/** Crash reports, only after a yes. They begin at the next start after it.
 * Whoever builds the app without a Firebase project has none of this, and is never asked. */
object Telemetry {
    private lateinit var app: Context
    private val saved get() = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
    val offered get() = BuildConfig.TELEMETRY
    val crashes get() = saved.getBoolean("crashes", false)
    var asked by mutableStateOf(true); private set

    fun start(context: Context) { app = context; asked = saved.getBoolean("askedToImprove", false) }
    /** Once Firebase runs: the manifest says off, so what the person chose is said again. */
    fun started() { runCatching { if (crashes) FirebaseCrashlytics.getInstance().setCrashlyticsCollectionEnabled(true) } }
    fun answered() { asked = true; saved.edit().putBoolean("askedToImprove", true).apply() }
    fun choose(crashes: Boolean) {
        saved.edit().putBoolean("crashes", crashes).apply()
        runCatching { FirebaseCrashlytics.getInstance().run { if (!crashes) deleteUnsentReports(); setCrashlyticsCollectionEnabled(crashes) } } // it is only there when it was on at the start
    }
}

/** Off until somebody turns it on. */
@Composable fun Improve(close: () -> Unit) {
    var crashes by remember { mutableStateOf(Telemetry.crashes) }
    Page(t("Help improve the app"), close) { padding ->
        Form(padding) {
            Text(t("It is off until you turn it on, and everything works without it."))
            Toggle(t("Send crash reports"), crashes, t("When the app stops working: what went wrong, the type of the phone and a random number. Deleted after 90 days.")) { crashes = it; Telemetry.choose(it) }
            Hint(t("Google (Firebase) processes them for us. You can change this any time in your profile."))
        }
    }
}
/** Asked once, on the first page and not during a search. No answer means no. */
@Composable fun AskToImprove(choose: () -> Unit) = Panel {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
        Text(t("Help improve the app"), style = MaterialTheme.typography.titleMedium)
        Text(t("You can let the app send crash reports. Nothing is sent unless you say yes."))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(Telemetry::answered) { Text(t("No, thanks")) }
            OutlinedButton({ Telemetry.answered(); choose() }) { Text(t("Choose")) }
        }
    }
}
