package app

import android.content.Context
import core.json
import java.text.DateFormat
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

/** The English text is the key, as on the web. The translations come from shared/texts. */
private var words = emptyMap<String, String>()
private var locale = Locale.UK

/** The language the texts are shown in, for messages the server writes. */
val language get() = if (words.isEmpty()) "en" else "hu"
fun loadTexts(context: Context) {
    val hungarian = context.resources.configuration.locales[0].language == "hu"
    locale = if (hungarian) Locale.forLanguageTag("hu-HU") else Locale.UK
    words = if (hungarian) json.decodeFromString(context.assets.open("hu.json").use { it.readBytes().decodeToString() }) else emptyMap()
}
fun t(key: String, vararg params: Pair<String, Any?>) = params.fold(words[key] ?: key) { s, (k, v) -> s.replace("{$k}", "$v") }
fun t(key: String, params: Map<String, String>) = params.entries.fold(words[key] ?: key) { s, (k, v) -> s.replace("{$k}", t(v)) }

fun km(m: Double) = if (m < 1000) "${m.roundToInt()} m" else NumberFormat.getInstance(locale).apply { maximumFractionDigits = 1 }.format(m / 1000) + " km"
fun time(ms: Double): String {
    val d = Date(ms.toLong()); val clock = DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(d)
    val today = Calendar.getInstance(); val day = Calendar.getInstance().apply { time = d }
    return if (today[Calendar.YEAR] == day[Calendar.YEAR] && today[Calendar.DAY_OF_YEAR] == day[Calendar.DAY_OF_YEAR]) t("today {time}", "time" to clock)
    else SimpleDateFormat(if (locale == Locale.UK) "d MMM" else "MMM d.", locale).format(d) + " " + clock
}
/** Anonymous helpers arrive from the server as "Anonymous 1234". */
fun who(name: String?) = name.orEmpty().replace("Anonymous ", t("Anonymous") + " ")
