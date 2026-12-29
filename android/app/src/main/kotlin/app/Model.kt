package app

import android.app.Application
import android.content.Context
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.PowerManager
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import core.*
import java.io.File
import java.io.IOException
import kotlin.random.Random
import kotlinx.coroutines.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

class App : Application() {
    lateinit var model: Model
    override fun onCreate() { super.onCreate(); loadTexts(this); Telemetry.start(this); Push.channels(this); model = Model(this) }
}

/** The sign-in survives a restart. There is only one server, so cookies always belong to that address. */
private class Cookies(context: Context, private val base: HttpUrl) : CookieJar {
    private val saved = context.getSharedPreferences("cookies", Context.MODE_PRIVATE)
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (url.host == base.host) saved.edit().apply { cookies.forEach { putString(it.name, it.toString()) } }.apply()
    }
    override fun loadForRequest(url: HttpUrl) =
        saved.all.values.mapNotNull { Cookie.parse(base, it as String) }.filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }
}

/** Lives as long as the process: a walk goes on when no screen is open. All state is changed on the main thread. */
class Model(private val app: Application) {
    enum class Ask { JOIN, TERMS, REGISTER, START, SIGN_IN, RESET }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val server = HttpServer(BuildConfig.SERVER, "SearchTogether (Android ${Build.VERSION.RELEASE}; ${Build.MODEL.filter { it.code in 32..126 }})", Cookies(app, BuildConfig.SERVER.toHttpUrl()))
    private val walks = WalkStore(File(app.filesDir, "walks"))
    private val outbox = Outbox(File(app.filesDir, "outbox"))
    /** Pictures and videos of reports that have arrived, or are waiting in one of the others. Nothing waits for them. */
    private val films = Outbox(File(app.filesDir, "files"))
    /** Calls for help and finds. They must not wait behind a long walk or a big photo on a weak signal. */
    private val urgent = Outbox(File(app.filesDir, "urgent"), calls = true)

    var me by mutableStateOf<Me?>(null); private set
    /** The profile this phone used last. Known without signal too. */
    private val who get() = me?.id ?: saved.getString("who", null)
    val known get() = who != null
    private fun remember() {
        val past = saved.getString("who", null)
        saved.edit().putString("who", me?.id).apply()
        if (past != null && past != me?.id) shelf.clear() // what one person was allowed to see is not for the next one
    }
    /** What was loaded once, for when there is no signal. */
    val shelf = Shelf(File(app.noBackupFilesDir, "shelf"))
    /** When the server last said how things are, if what is on the screen may be older than that. */
    var savedAt by mutableStateOf<Long?>(null); private set
    private var heard: Long? = null
    /** The list, the profile and the notices come from this start of the app, not from an earlier one. */
    private var fresh = false
    private var terms = ""
    /** The server can send e-mail. */
    var mail by mutableStateOf(false); private set
    /** An invitation that waits until the person has a name or an account. */
    private var invitation: String? = null
    /** The link somebody uses to choose a new password. */
    var reset = ""; private set
    private val saved = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
    /** What this person chose to see, search by search. The rest is up to the team, then to the app. */
    private var chosen by mutableStateOf(saved.getString("chosenLayers", null)?.let { runCatching { json.decodeFromString<Map<String, Map<String, Boolean>>>(it) }.getOrNull() }.orEmpty())
    val layers get() = Layers(live?.info?.layers.orEmpty(), chosen[caseId].orEmpty(), only ?: focus.takeIf { area == null }, area, opened)
    /** Somebody at a big screen coordinates, so the team is only spared on a phone. */
    val focus get() = live?.takeIf { it.taken != whole && (!it.staff || !broad) }?.focus
    val briefs get() = live?.briefs == true && walk == null && focus == null
    /** The task for which somebody wants to see everything all the same. */
    var whole by mutableStateOf<String?>(null)
    var broad by mutableStateOf(false)
    /** Only these are on the map, until this person wants the rest back. */
    var only: Set<String>? get() = narrowed; set(value) { narrowed = value; quick = null }
    private var narrowed by mutableStateOf<Set<String>?>(null)
    /** The ready-made filter behind `only`: it follows what happens. */
    var quick by mutableStateOf<Quick?>(null); private set
    fun found(q: Quick) = live?.quick(q, position?.let { it.lat to it.lng }, System.currentTimeMillis().toDouble()).orEmpty()
    fun narrow(q: Quick): List<Found> { val x = found(q); narrowed = x.map { it.key }.toSet(); quick = q; return x }
    /** Only what is in this outline is on the map and in the lists. */
    var area by mutableStateOf<List<List<Double>>?>(null)
    /** What was opened last stays on the map, whatever the filter says. */
    var opened by mutableStateOf<String?>(null)
    fun showAll() { val id = caseId ?: return; if (focus != null) { whole = live?.taken; only = null; area = null; return }; only = null; area = null; chosen = chosen + (id to Layers.all.associate { it.first to true }); saved.edit().putString("chosenLayers", json.encodeToString(chosen)).apply() }
    fun show(layer: String, on: Boolean) { val id = caseId ?: return; only = null; chosen = chosen + (id to chosen[id].orEmpty() + (layer to on)); saved.edit().putString("chosenLayers", json.encodeToString(chosen)).apply() }
    /** The zones this phone stands in, so that each warns once when it is entered. */
    private var within = emptySet<String>()
    private fun warn(p: Fix) {
        val l = live ?: return; if (p.acc > 100) return
        val now = l.zones.filter { it.warns && it.has(p.lat, p.lng) }
        for (z in now) if (z.id !in within) {
            val title = t(lookOf(z.kind).label) + ": " + z.name; val text = listOf(z.note.orEmpty(), t(if (z.kind == "danger") "Take care, or go round it." else "Please leave this place.")).filter { it.isNotEmpty() }.joinToString(" ")
            alerts++; toast = "$title. $text"
            if (!visible) Push.show(app, "zone ${z.id}", title, text, "/s/${l.info.id}?about=zone.${z.id}", "messages")
        }
        within = now.map { it.id }.toSet()
    }
    var list by mutableStateOf(emptyList<Summary>()); private set
    var loaded by mutableStateOf(false); private set
    var traits by mutableStateOf<List<Trait>>(emptyList()); private set // chips for the missing person
    var sources by mutableStateOf<List<Trait>>(emptyList()); private set
    var found by mutableStateOf<Int?>(null); private set // people found so far, on the whole site
    /** Whether the server can reach Android phones, and whether this one is signed up. */
    var canPush by mutableStateOf(false); private set
    private var together by mutableStateOf(saved.getBoolean("together", false))
    /** Markers close together as one with their number. Everybody as they like it. */
    private var beside by mutableStateOf(saved.getBoolean("filterPanel", false))
    private var aside by mutableStateOf(saved.getBoolean("panel", true))
    /** The lists beside the map, for as long as the person wants them there. Whatever needs an answer brings them back. */
    var paneled get() = aside; set(on) { if (on != aside) { aside = on; saved.edit().putBoolean("panel", on).apply() } }
    /** The filter stands beside the map on a big screen. */
    var filters get() = beside; set(on) { beside = on; saved.edit().putBoolean("filterPanel", on).apply() }
    private var names by mutableStateOf(saved.getBoolean("legend", true))
    /** The legend under the map on a big screen says the names too. */
    var legend get() = names; set(on) { names = on; saved.edit().putBoolean("legend", on).apply() }
    var grouped get() = together; set(on) { together = on; saved.edit().putBoolean("together", on).apply() }
    var pushOn by mutableStateOf(saved.getBoolean("push", false)); private set
    private var pushedFor: String? = null
    private var liveNow by mutableStateOf<Live?>(null)
    var live: Live? get() = liveNow; private set(value) { liveNow = value; quick?.let { q -> narrowed = found(q).map { it.key }.toSet() } }
    var caseId by mutableStateOf<String?>(null); private set
    var online by mutableStateOf(true); private set
    var toast by mutableStateOf<String?>(null)
    var asking by mutableStateOf<Ask?>(null)
    var alerts by mutableIntStateOf(0); private set

    // recording
    var walk by mutableStateOf<Walk?>(null); private set
    var meters by mutableDoubleStateOf(0.0); private set
    var position by mutableStateOf<Fix?>(null); private set
    var gap by mutableIntStateOf(0); private set
    var waiting by mutableIntStateOf(0); private set
    var unsent by mutableIntStateOf(0); private set
    /** A call for help, or a find, that nobody has received yet. */
    var unheard by mutableStateOf(false); private set
    /** It will not go out by itself any more. */
    var stuck by mutableStateOf(false); private set
    /** Who has to sign in, or join, so that it goes: JOIN when anybody will do. */
    var asleep by mutableStateOf<Ask?>(null); private set
    /** Something of somebody who is not signed in here now. */
    var left by mutableStateOf(false); private set
    var gpsProblem by mutableStateOf<String?>(null)
    private var recorder: Recorder? = null
    /** Where they went on this walk, fast or slow. */
    var path by mutableStateOf(emptyList<List<Fix>>()); private set
    /** Too fast to search: how fast, in km/h. */
    var fast by mutableStateOf<Int?>(null); private set
    private fun shown(r: Recorder?) { meters = r?.meters ?: meters; path = r?.path.orEmpty(); fast = r?.takeIf { it.fast }?.speed }
    private var lastUpload = 0L
    /** The battery has to last: during a walk the position is measured, drawn and sent less often. */
    var saving by mutableStateOf(false); private set
    /** What the person has chosen for this walk. null: the phone decides, when it runs low or saves power itself. */
    private var choice: Boolean?
        get() = if (saved.contains("saving")) saved.getBoolean("saving", false) else null
        set(on) = saved.edit().apply { if (on == null) remove("saving") else putBoolean("saving", on) }.apply()
    fun save(on: Boolean) { choice = on; power() }
    private fun power() {
        val b = app.getSystemService(BatteryManager::class.java)
        val low = app.getSystemService(PowerManager::class.java).isPowerSaveMode || (!b.isCharging && b.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) in 1..20)
        val now = walk != null && (choice ?: low)
        if (now != saving) { saving = now; Walking.now?.listen() }
    }
    private var stream: Job? = null
    /** Searches whose team may send this person somewhere, and so sees roughly where they are. Remembered, because it goes on until it is turned off. */
    var ready by mutableStateOf(saved.getStringSet("duty", null).orEmpty().toSet()); private set
    /** Where they said yes and are on the way: the request of each search. That team sees exactly where they are until they are done. */
    var way by mutableStateOf(saved.getStringSet("way", null).orEmpty().associate { it.substringBefore(' ') to it.substringAfter(' ') }); private set
    val duty get() = ready + way.keys
    /** What to ask the phone for: the exact place (true), or a rough one. */
    var askPlace by mutableStateOf<Boolean?>(null); private set
    private val placeAsked = mutableSetOf<Pair<String, Boolean>>()
    private class Told(val fix: Fix, val exact: Boolean, val at: Long, var pace: Long)
    private val told = mutableMapOf<String, Told>(); private var telling = false
    private var measuring by mutableStateOf(false)
    /** How closely the place is followed: exact while walking, good while on the way, and easy on the battery while waiting. */
    enum class Care { WALK, WAY, WAIT }
    val care get() = if (walk != null || walks.current != null) Care.WALK else if (way.isNotEmpty() || (measuring && ready.isNotEmpty())) Care.WAY else if (ready.isEmpty()) null else Care.WAIT
    private var running: Care? = null
    var visible = false; private set
    /** The person has gone through what this phone needs, so that it does not end the app. */
    var steady by mutableStateOf(saved.getBoolean("steady", false)); private set
    /** The phone ended the app during a walk, since then. */
    var cut by mutableStateOf(saved.getBoolean("cut", false)); private set
    fun setUp() { steady = true; cut = false; saved.edit().putBoolean("steady", true).putBoolean("cut", false).apply() }
    /** The system's question about the battery comes by itself only once, and once more before the first walk. */
    fun askStay(): Boolean { val key = if (care == Care.WALK) "stayWalk" else "stay"; return !saved.getBoolean(key, false).also { saved.edit().putBoolean(key, true).apply() } }
    /** The notification centre. `unread` is also the number on the bell. */
    var notices by mutableStateOf(emptyList<Notice>()); private set
    var talks by mutableStateOf(emptyList<Talk>()); private set
    var unread by mutableStateOf(Notices.Unread()); private set
    /** What to open once the search is there: a conversation or a report. */
    sealed interface Wish { data class Talk(val with: String) : Wish; data class Open(val about: About) : Wish }
    var wish by mutableStateOf<Wish?>(null)
    /** Whoever has just started to search is asked once in each search whether they offer other help too. */
    var volunteer by mutableStateOf(false)
    /** The conversation on the screen. What arrives in it needs no notification. */
    var talking: String? = null
    fun reading(with: String?) = visible && with != null && talking == with
    /** Alarms this person has put away. */
    var muted by mutableStateOf(emptySet<String>())
    /** What Ctrl and a letter does on the screen that is open. Returns whether it did something. */
    var keys: (Int) -> Boolean = { false }
    val fixes = Channel<Fix>(Channel.UNLIMITED)

    val joined get() = me?.id != null

    init {
        // A message can start the process without a screen, so Google's part has to be ready before the server answers.
        saved.getString("google", null)?.let { g -> runCatching { Push.prepare(app, json.decodeFromString<Google>(g)) } }
        kept<Config>("config")?.let { c -> terms = c.terms; mail = c.mail; found = c.found; traits = c.traits; sources = c.sources }
        kept<Me>("me")?.takeIf { it.id == who }?.let { m ->
            me = m
            kept<List<Summary>>("overview")?.let { list = it; loaded = true }
            kept<Notices>("notices")?.let { n -> notices = n.notices; talks = n.talks; unread = n.unread }
        }
        scope.launch(Dispatchers.IO) { shelf.prune() }
        scope.launch {
            resumeWalk()
            scope.launch { for (p in fixes) take(p) } // one consumer, so the points stay in order
            scope.launch { while (true) { call(); delay(5000) } }
            while (true) { power(); sync(); tellTeam(); if (visible && (!fresh || (!online && caseId == null))) refresh(); delay(8000) }
        }
    }

    // server

    private fun say(e: Throwable) {
        if (e is CancellationException) throw e
        if (e !is ApiError) { android.util.Log.e("search", "unexpected", e); toast = t("Server error"); return }
        when (e.code) {
            428 -> asking = Ask.TERMS
            401 -> asking = Ask.JOIN
            else -> toast = t(e.message, e.params)
        }
    }
    /** Runs something the user asked for and shows what went wrong. Returns whether it worked. */
    suspend fun attempt(work: suspend () -> Unit) = try { work(); true } catch (e: Exception) { say(e); false }
    suspend inline fun <reified T> get(path: String): T = decode(server.send("GET", path))
    suspend inline fun <reified T> fetch(path: String, key: String = path): T {
        val text = server.send("GET", path); val value = decode<T>(text)
        withContext(Dispatchers.IO) { shelf.put(key, text) }
        return value
    }
    inline fun <reified T> kept(key: String): T? = shelf.text(key)?.let { try { decode<T>(it) } catch (_: ApiError) { null } }
    /** The newest there is: from the server, or without signal what it said last, if that is not too old. */
    suspend inline fun <reified T> read(path: String, hours: Int = 24 * 30): T = try { fetch(path) } catch (e: ApiError) {
        val at = shelf.at(path)
        if (e.code != null || at == null || System.currentTimeMillis() - at > hours * 3_600_000L) throw e
        withContext(Dispatchers.IO) { kept<T>(path) } ?: throw e
    }
    /** A picture never changes under the same name. */
    suspend fun photo(name: String): ByteArray? = withContext(Dispatchers.IO) {
        val key = "photos/$name"
        shelf.get(key) ?: runCatching { java.io.ByteArrayOutputStream().also { server.download("/$key", it) }.toByteArray() }.getOrNull()?.also { shelf.put(key, it) }
    }
    fun launch(work: suspend Model.() -> Unit) { scope.launch { work() } }
    fun <T> async(work: suspend () -> T) = scope.async { work() }

    suspend fun refresh() {
        online = refreshed() || run { delay(1500); refreshed() } // one request that got stuck is no outage
        loaded = true
    }
    private suspend fun refreshed() = try {
        val c = fetch<Config>("/api/config", "config"); terms = c.terms; mail = c.mail; found = c.found; traits = c.traits; sources = c.sources
        val now = server.send("GET", "/api/me")
        me = decode(now); remember(); withContext(Dispatchers.IO) { shelf.put("me", now) } // in this order: another profile empties the shelf
        list = fetch("/api/overview", "overview"); fresh = true
        val closed = list.filter { it.status != "active" && it.id != caseId }.map { it.id }
        scope.launch(Dispatchers.IO) { for (id in closed) if (shelf.search(id)?.first?.info?.status == "active") shelf.forget(id) } // it holds what is deleted when a search closes
        if (joined && me?.terms == false && asking == null && walk == null) asking = Ask.TERMS // nothing would be accepted from them until then
        canPush = c.push?.android?.let { g -> runCatching { Push.prepare(app, g); saved.edit().putString("google", json.encodeToString(g)).apply() }.isSuccess } == true
        if (pushOn && canPush && me?.id != null) launch { if (pushedFor != me?.id || !stillOn()) renewPush() } // every new sign-in, registering too, ends the subscription of the old one
        readNotices()
        true
    } catch (_: ApiError) { false }
    /** Whether this has not been shown on this phone yet. */
    fun firstTime(what: String) = !saved.getBoolean(what, false).also { if (!it) saved.edit().putBoolean(what, true).apply() }
    suspend fun readNotices() {
        val n = if (!joined) Notices() else try { fetch<Notices>("/api/me/notices?lang=$language", "notices") } catch (_: ApiError) { return } // an older server has none
        notices = n.notices; talks = n.talks; unread = n.unread
    }
    /** They stay marked as new on the screen until the list is opened again. */
    suspend fun sawNotices() {
        val t = notices.maxOfOrNull { it.t } ?: return
        if (unread.notices == 0) return
        unread = unread.copy(notices = 0)
        try { server.post("/api/me/notices/read") { put("until", t) } } catch (_: ApiError) {}
    }
    /** `with`: a private conversation, or `chat` or `staff`. */
    suspend fun saw(with: String, until: Double) {
        val id = caseId ?: return
        if (!joined || until <= (live?.read?.get(with) ?: 0.0)) return
        live = live?.seen(with, until)
        try { server.post("/api/cases/$id/read") { put("with", with); put("t", until) } } catch (_: ApiError) { return }
        readNotices()
    }
    /** A private message, with or without signal. A helper always writes to the team. */
    suspend fun write(text: String, with: String?, case: String? = null) = send("direct", case = case) { put("text", text); if (with != null) put("with", with) }
    /** An answer to a request in the centre. */
    suspend fun reply(n: Notice, status: String) {
        val news = answer(n.case ?: return, n.order ?: return, if (status == "accepted" && n.others > 0) "also" else status)
        if (news != null) toast = news.second
        readNotices()
    }
    /** When the place around which somebody wants to hear of things was last sent, and whether this profile was asked for it. */
    var nearAt get() = saved.getLong("nearAt", 0); set(t) = saved.edit().putLong("nearAt", t).apply()
    suspend fun turnPush(on: Boolean): Boolean {
        if (!on) {
            if (!attempt { server.post("/api/me/push", "DELETE") }) return false
            Push.forget(); setPush(false)
            return true
        }
        if (!Push.allowed(app)) { toast = t("Notifications are blocked. Allow them in the settings of your phone or browser."); return false }
        val address = Push.address() ?: run { toast = t(if (online) "Google Play services are missing or don’t answer, so this phone can’t get notifications." else "Can’t reach the server"); return false }
        return attempt { signUp(address) }
    }
    /** Asked once, right after the first start. Who says yes is signed up as soon as there is a profile. */
    fun askPush(): Boolean = canPush && !saved.getBoolean("pushAsked", false).also { if (!it) saved.edit().putBoolean("pushAsked", true).apply() }
    fun pushAllowed() { setPush(true); if (me?.id != null) launch { renewPush() } }
    /** Google may change the address of the phone. */
    @Serializable private data class Subscribed(val on: Boolean = true)
    private suspend fun stillOn() = try { get<Subscribed>("/api/me/push").on } catch (_: ApiError) { true }
    suspend fun renewPush() { if (pushOn) try { Push.address()?.let { signUp(it) } } catch (_: ApiError) {} }
    private suspend fun signUp(address: String) {
        server.post("/api/me/push") { put("kind", "android"); put("address", address); put("lang", language); put("actions", true); put("reply", true) }
        pushedFor = me?.id; setPush(true)
    }
    private fun setPush(on: Boolean) { pushOn = on; saved.edit().putBoolean("push", on).apply() }
    suspend fun join(name: String, anonymous: Boolean, phone: String): Boolean {
        if (terms.isEmpty()) refresh()
        val ok = attempt { me = decode(server.post("/api/me") { put("name", if (anonymous) "" else name); put("anon", anonymous); put("phone", phone); put("terms", terms) }) }
        if (ok) { refresh(); caseId?.let(::open); continueInvitation() }
        return ok
    }
    /** Changes the profile. The answer is always the new profile. */
    suspend fun update(path: String, body: JsonObjectBuilder.() -> Unit) = attempt { me = decode(server.post(path, body = body)) }
    /** What waits on this phone belongs to the profile used until now. */
    private suspend fun busy(): Boolean {
        if (walk == null && withContext(Dispatchers.IO) { walks.waiting(who) + outbox.count(who) + urgent.count(who) + films.count(who) } == 0) return false
        toast = t("Finish your search and wait until it is uploaded.")
        return true
    }
    suspend fun signOut() { if (busy()) return; stopTelling(); if (attempt { server.post("/api/logout") }) shelf.clear(); leave() }
    suspend fun upload(photo: ByteArray): String = json.parseToJsonElement(server.send("POST", "/api/photos", photo)).jsonObject["photo"]!!.jsonPrimitive.content
    suspend fun acceptTerms() = attempt {
        terms = get<Config>("/api/config").terms // they may have changed while the app was open
        me = decode(server.post("/api/me/terms") { put("terms", terms) })
        told.clear(); launch { sync(); tellTeam() } // what has been waiting for this
    }
    suspend fun account(register: Boolean, name: String, email: String, password: String): Boolean {
        if (!register && joined && busy()) return false
        val ok = attempt {
            me = decode(server.post(if (register) "/api/register" else "/api/login") { put("email", email); put("password", password); put("terms", terms); if (register) put("name", name) })
        }
        if (ok) { refresh(); caseId?.let(::open); continueInvitation() }
        return ok
    }
    suspend fun deleteProfile(password: String): Boolean {
        if (busy()) return false
        val ok = attempt { server.post("/api/me", "DELETE") { put("password", password) } }
        if (ok) { shelf.clear(); keep(emptySet(), emptyMap()); refresh() }
        return ok
    }

    // one search

    fun open(id: String) {
        stream?.cancel()
        if (caseId != id) { only = null; area = null; opened = null; live = null; savedAt = null; heard = null }
        caseId = id
        stream = scope.launch {
            if (live == null) withContext(Dispatchers.IO) { shelf.search(id)?.let { (l, at) -> recolor(l) to at } }?.let { (l, at) -> live = l; savedAt = at; heard = at }
            follow(id)
        }
    }
    fun leave() { stream?.cancel(); live = null; savedAt = null; heard = null; caseId = null; wish = null; launch { refresh() } }
    fun active(on: Boolean) {
        visible = on
        if (!on) { stream?.cancel(); return }
        launch { refresh() }
        caseId?.let(::open)
        running = null; runGps() // the system may have ended it
    }
    fun opened(link: Uri) {
        val parts = (if (link.scheme == "searchtogether") listOfNotNull(link.host) else emptyList()) + link.pathSegments
        if (parts.size != 2) return
        if (parts[0] == "s") { if (visit(parts[1])) wish = link.getQueryParameter("with")?.let { Wish.Talk(it) } ?: link.getQueryParameter("about")?.let(About::of)?.let { Wish.Open(it) } }
        if (parts[0] == "join") launch { useLink(parts[1]) }
    }
    /** Accepts the address of a search or an invitation, as it was copied from a message. */
    fun use(text: String): Boolean {
        val (kind, code) = Regex("/(s|join)/([\\w-]+)").find(text)?.destructured ?: return false
        if (kind == "s") visit(code) else launch { useLink(code) }
        return true
    }
    /** Whoever is out searching stays in their own search, so that they find the way back and their calls for help reach the right team. */
    fun visit(id: String): Boolean {
        if (walk == null || walk?.caseId == id) { open(id); return true }
        toast = t("You are still searching for {name}.", "name" to (live?.info?.name ?: t("somebody"))); return false
    }
    /** The request this person has just finished or given back. */
    var ended: String? = null
    @Serializable private data class Link(val kind: String, val role: String? = null, val case_name: String? = null)
    @Serializable private data class Used(val case_id: String? = null)
    /** A link that needs a yes, because it changes who this person is or what they may do. */
    class Offer(val code: String, val title: String, val text: String, val button: String, val account: Boolean = false)
    var offer by mutableStateOf<Offer?>(null)
    private suspend fun useLink(code: String) {
        invitation = null
        attempt {
            val link = get<Link>("/api/links/$code")
            offer = when (link.kind) {
                "reset" -> { if (busy()) return@attempt; reset = code; asking = Ask.RESET; return@attempt }
                "device" -> if (busy()) return@attempt else Offer(code, t("Sign in on this device"), t("You’ll use the same profile that created the link."), t("Join"))
                "operator" -> Offer(code, t("Invitation"), t("You will be an operator of this site, with access to every search."), t("Accept"), true)
                "invite" -> Offer(code, t("Invitation"), t("You will be {role} in the search for {name}.", "role" to t(when (link.role) { "trusted" -> "approved volunteer"; "family" -> "close relative"; "moderator" -> "moderator"; else -> "admin" }), "name" to link.case_name), t("Accept"), link.role != "trusted" && link.role != "family")
                else -> { accept(code); return@attempt }
            }
        }
    }
    fun accept(offer: Offer) {
        if (offer.account && me?.email == null && me?.admin != true) { invitation = offer.code; asking = Ask.REGISTER } else launch { accept(offer.code) }
    }
    private suspend fun accept(code: String) {
        invitation = null
        try {
            val used = decode<Used>(server.post("/api/links/$code"))
            refresh()
            toast = t("You’re in")
            used.case_id?.let { visit(it) }
        } catch (e: ApiError) {
            if (e.code == 401 || (e.code == 403 && e.message == "Create an account first")) { invitation = code; asking = if (e.code == 401) Ask.JOIN else Ask.REGISTER } else say(e)
        }
    }
    private fun continueInvitation() { invitation?.let { launch { accept(it) } } }

    /** Of the server. Asked until it is ours: the server may be newer, or older, than this app. */
    private var grid: Double? = null
    private suspend fun load(id: String): Live = coroutineScope {
        if (grid != Geo.GRID) grid = get<Config>("/api/config").grid
        val whole = async { server.send("GET", "/api/cases/$id") }
        val cells = async { server.send("GET", "/api/cases/$id/cells") }
        val people = async { server.send("GET", "/api/cases/$id/searchers") }
        val (a, b, c) = awaitAll(whole, cells, people)
        val l = withContext(Dispatchers.Default) { Live.load(a, b, c, grid) }
        withContext(Dispatchers.IO) { shelf.keep(id, a, b, c, grid) }
        scope.launch { for (p in listOf(l.info.photo) + l.info.facts.map { it.photo } + l.pins.takeLast(60).flatMap { it.media }.filter { !it.endsWith(".mp4") } + l.messages.takeLast(60).map { it.photo }) if (p != null) photo(p) } // so that they can be opened out there too
        Tiles.save(app, l.info.seen_lat, l.info.seen_lng)
        withContext(Dispatchers.Default) { recolor(l) }
    }
    /** The strip of the current walk may not have reached the server yet. */
    private fun recolor(l: Live): Live {
        val w = walk?.takeIf { it.caseId == l.info.id } ?: return l
        return l.cover(replay(w.mode, walks.points(w)).second)
    }
    private fun replay(mode: Mode, points: List<Fix>): Pair<Recorder, List<Cell>> {
        val r = Recorder(mode); val cells = mutableListOf<Cell>()
        for (p in points) r.look(p)?.let { r.keep(p, it); cells += it }
        return r to cells
    }

    /** The search has ended, and with it the walk. What is still on the phone goes up later. */
    private suspend fun over(id: String) {
        if (walk?.caseId != id || live?.info?.let { it.id == id && it.status != "active" } != true) return
        withContext(Dispatchers.IO) { walks.finish() }
        stopped()
    }
    /** Connects first and loads after the first ping. Events wait in the stream meanwhile, so nothing is missed. */
    private suspend fun follow(id: String) {
        var tries = 0
        while (true) {
            var ready = false; var cut = false
            try {
                server.events(id).collect { (name, data) ->
                    if (!ready) { live = load(id); online = true; ready = true; tries = 0; savedAt = null; followDuty(); over(id) }
                    heard = System.currentTimeMillis()
                    if (name == "reload" || !withContext(Dispatchers.IO) { shelf.note(id, name, data) }) throw IOException("reload")
                    if (name == "alert") alerts++
                    val going = live?.job?.mine
                    live = live?.apply(name, data)
                    // Whoever is on the way has to hear that they can turn round, unless they said so themselves.
                    if (name == "needs" && going?.status == "accepted" && !going.checking && going.id != ended && live?.needs.orEmpty().none { it.mine?.id == going.id && it.mine?.status == "accepted" }) toast = t("The team called it off. You are not needed there any more.")
                    if (name == "offers" || name == "needs" || name == "case") followDuty()
                    if (name == "case") over(id)
                    if (name == "direct" || name == "read") launch { readNotices() }
                    if (name == "notice") launch { delay(Random.nextLong(3000)); readNotices() } // everybody gets it in the same moment
                }
            } catch (e: CancellationException) { throw e }
            // a search that is gone takes its walk with it
            catch (e: ApiError) { if (e.code == 404) { if (walk?.caseId == id) { withContext(Dispatchers.IO) { walks.finish() }; stopped() }; withContext(Dispatchers.IO) { shelf.forget(id) }; say(e); leave(); return }; cut = true }
            catch (e: IOException) { cut = e.message != "reload" }
            // Some networks cut or block the stream while everything else works. Only if that fails too, the server can’t be reached.
            if (cut) try { live = load(id); online = true; savedAt = null; heard = System.currentTimeMillis() } catch (_: ApiError) { online = false; savedAt = heard }
            // After an outage thousands of phones come back at once, so each waits a little longer every time, and none at the same moment.
            delay(Random.nextLong(2000, minOf(30_000L, 6000L shl minOf(tries++, 3))))
        }
    }

    suspend fun askToJoin() { val id = caseId ?: return; if (attempt { server.post("/api/cases/$id/join") }) toast = t("Sent. The team will let you in.") }
    /** Something an organiser does to the open search. The change comes back through the event stream. */
    suspend fun act(method: String, path: String, body: JsonObjectBuilder.() -> Unit = {}): Boolean {
        val id = caseId ?: return false
        return attempt { server.post("/api/cases/$id" + if (path.isEmpty()) "" else "/$path", method, body) }
    }
    suspend fun change(kind: String, id: String, status: String) {
        val case = caseId ?: return
        attempt { server.post("/api/cases/$case/$kind/$id", "PATCH") { put("status", status) } }
    }
    /** Reports, messages and offers. They are on disk when this returns, with or without signal. */
    suspend fun send(kind: String, photo: ByteArray? = null, case: String? = null, files: List<File> = emptyList(), body: JsonObjectBuilder.() -> Unit) {
        val what = buildJsonObject { body(); if (files.isNotEmpty()) put("files", files.size) }; val now = kind == "pins" && what["type"]?.jsonPrimitive?.content in listOf("sos", "found")
        val id = case ?: (if (now) walk?.caseId else null) ?: caseId ?: return
        if (!attempt { withContext(Dispatchers.IO) {
            val key = (if (now) urgent else outbox).add("/api/cases/$id/$kind", what, photo, who)
            for (f in files) films.add("/api/cases/$id/files", buildJsonObject { put("of", key) }, f.readBytes(), who)
        } }) return
        if (now) {
            launch { if (call()) toast = t("Sent, thank you"); if (files.isNotEmpty()) sync() }
            launch { delay(1500); listen() } // says so while it is still trying
            return
        }
        launch { 
            sync(); if (withContext(Dispatchers.IO) { outbox.count(who) } == 0) return@launch
            val now = runCatching { get<Me>("/api/me") }.getOrNull()
            if (now != null && now.id == null) { me = now; remember(); asking = Ask.JOIN }
            else if (now != null && !now.terms) { me = now; asking = Ask.TERMS } else toast = t("Saved. It will be sent when there is signal.")
        }
    }

    // recording

    /** Location permission has been granted by now. */
    suspend fun start(mode: Mode, people: Int) {
        val id = caseId ?: return
        if (!attempt { walk = withContext(Dispatchers.IO) { walks.start(id, mode, people, who) } }) return
        recorder = Recorder(mode); shown(recorder); gap = 0; gpsProblem = null
        runGps()
        sync()
        val l = live
        if (l != null && l.info.id == id && !l.staff && l.duty == null && l.offers.none { it.mine } && walk != null && caseId == id && firstTime("offer $id")) volunteer = true
    }
    suspend fun finish() {
        attempt { withContext(Dispatchers.IO) { walks.finish() } }
        val n = meters.toInt()
        stopped()
        sync()
        toast = if (waiting > 0) t("Thank you! Your track is on your phone and uploads once there is signal.") else t("Thank you! You searched {n} meters.", "n" to n)
    }
    private fun stopped() { choice = null; saving = false; walk = null; recorder = null; shown(null); gpsProblem = null; runGps() }

    /** Android allows this only while the app is on screen, or right after a button in a notification. */
    private fun startService() = try { app.startForegroundService(Intent(app, Walking::class.java)); true } catch (_: IllegalStateException) { if (visible) gpsProblem = t("Location access is blocked. Allow it in Settings."); false }
    /** The service could not get the place: it is tried again when the app is opened. */
    fun serviceEnded() { running = null }

    /** The app was closed or the phone restarted during a walk: go on, and be honest about the gap. */
    private suspend fun resumeWalk() {
        val w = walks.current ?: return
        val points = withContext(Dispatchers.IO) { walks.points(w) }
        gap = ((System.currentTimeMillis() - (points.lastOrNull()?.t ?: w.started)) / 60_000).toInt()
        if (gap in 3..12 * 60) { steady = false; cut = true; saved.edit().putBoolean("steady", false).putBoolean("cut", true).apply() }
        if (gap > 12 * 60) { withContext(Dispatchers.IO) { walks.finish() }; return } // nobody walks on the next day without noticing
        val r = replay(w.mode, points).first
        recorder = r; shown(r); walk = w
        if (caseId != w.caseId) if (visible) open(w.caseId) else caseId = w.caseId // a link may have opened another one in the meantime
        if (visible) runGps()
    }
    private suspend fun take(p: Fix) {
        if (walk == null && duty.isEmpty()) return
        power()
        val w = walk; val last = position
        if (saving && w != null && last != null && p.t - last.t < w.mode.pause * 1000 - 500 && (last.acc <= 40 || p.acc > 40)) return
        // The app was alive, but the phone gave it no place.
        if (w != null && last != null && last.t > w.started && p.t - last.t > 3 * 60_000) gap += ((p.t - last.t) / 60_000).toInt()
        position = p
        warn(p)
        gpsProblem = if (has(Manifest.permission.ACCESS_FINE_LOCATION)) null else t("Precise location is off, so covered ground can’t be recorded. Turn it on in Settings.")
        launch { tellTeam() }
        if (walk == null) return
        val r = recorder ?: return
        val cells = r.look(p) ?: return
        try { withContext(Dispatchers.IO) { walks.add(p) } } catch (_: IOException) { gpsProblem = t("Server error"); return } // not on disk, so it does not count
        r.keep(p, cells)
        shown(r)
        if (walk?.caseId == caseId) live = live?.cover(cells)
        if (System.currentTimeMillis() - lastUpload > 8000) launch { sync() }
    }

    // available for the team

    private fun keep(ready: Set<String> = this.ready, way: Map<String, String> = this.way) {
        if (ready != this.ready || way != this.way) {
            this.ready = ready; this.way = way
            saved.edit().putStringSet("duty", ready).putStringSet("way", way.map { "${it.key} ${it.value}" }.toSet()).apply()
        }
        runGps()
    }
    private fun has(p: String) = app.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    /** The open search decides. The question for permission comes here, right after the person has turned it on or said yes. */
    private fun followDuty() {
        val l = live ?: return; val id = l.info.id; val order = l.job?.mine?.takeIf { it.status == "accepted" }?.id
        keep(if (l.duty == null) ready - id else ready + id, if (order == null) way - id else way + (id to order))
        val exact = order != null
        if (id in duty && !has(if (exact) Manifest.permission.ACCESS_FINE_LOCATION else Manifest.permission.ACCESS_COARSE_LOCATION) && placeAsked.add(id to exact)) askPlace = exact
    }
    fun placeAnswered() {
        askPlace = null
        gpsProblem = if (has(Manifest.permission.ACCESS_COARSE_LOCATION)) null else t("Location access is blocked. Allow it in Settings.")
        running = null; runGps()
    }
    /** Turned on or off by the person. Turning it off also takes back what they had accepted. */
    suspend fun available(on: Boolean, id: String): Boolean {
        try { server.post("/api/cases/$id/available") { put("on", on) } }
        catch (e: ApiError) { if (on || e.temporary) { say(e); return false } } // otherwise the search or the offer is gone, so nobody sees it
        if (!on) { ended = way[id] ?: ended; keep(ready - id, way - id) }
        return true
    }
    /** Nobody is told any more where this person is, in any search. */
    suspend fun stopTelling() {
        for ((id, order) in way) try { answerOrder(id, order, "declined"); keep(way = way - id) } catch (e: ApiError) { if (!e.temporary) keep(way = way - id) else say(e) }
        for (id in ready) available(false, id)
    }
    private suspend fun answerOrder(id: String, order: String, status: String) { if (status == "declined" || status == "done") ended = order; server.post("/api/cases/$id/orders/$order", "PATCH") { put("status", status) } }
    /** The answer given in a notification, without opening the app. Returns what the person has to know, if anything. */
    suspend fun answer(id: String, order: String, status: String): Pair<String, String>? {
        val yes = status == "accepted" || status == "also"; val before = way
        // Before the server is asked: only right after the tap does the system let the service start without a screen.
        if (yes) keep(way = way + (id to order))
        try { answerOrder(id, order, status) } catch (e: ApiError) {
            if (yes) keep(way = before)
            return if (e.code == 409) null else t("Your answer was not sent") to t(e.message, e.params) // 409: somebody was faster, and the next notification asks about that
        }
        if (!yes && way[id] == order) keep(way = way - id)
        return if (yes && !visible && running == null) t("On your way") to t("Open the app, so that the team sees where you are on the way.") else null
    }
    private fun runGps() {
        val need = care
        if (need == running) return
        running = need
        if (need == null) { Watch.clear(app); app.stopService(Intent(app, Walking::class.java)); position = null; gpsProblem = null; told.clear() }
        else if (need == Care.WALK || has(Manifest.permission.ACCESS_COARSE_LOCATION)) { if (!startService()) running = null } else running = null
    }
    /** Close enough to stand in a report or a message. Whoever only waits is known just roughly. */
    val place get() = position?.takeIf { it.acc <= 200 && System.currentTimeMillis() - it.t < 120_000 }
    /** Asks the phone for the exact place once, for a report. null: it is not known, so the person has to show it on the map. */
    suspend fun measure(): Fix? {
        place?.let { return it }
        if (duty.isEmpty()) return null
        measuring = true; runGps()
        try { repeat(60) { delay(250); place?.let { return it } } } finally { measuring = false; runGps() }
        return null
    }
    @Serializable private data class Every(val every: Long? = null, val going: Boolean? = null)
    /** Only the newest place, and nothing is kept for later: an old one would be of no use to the team. Who only waits tells it seldom, and rounded. */
    private suspend fun tellTeam() {
        val p = position ?: return
        if (telling) return
        telling = true
        try {
            for (id in duty) {
                if (id == walk?.caseId) continue // the points of a walk tell the same
                val exact = id in way; val last = told[id]?.takeIf { it.exact == exact }; val now = System.currentTimeMillis()
                if (exact && p.acc >= 1000 && has(Manifest.permission.ACCESS_FINE_LOCATION)) continue // a better one is coming
                if (last != null && (now - last.at < last.pace || (exact && now - last.at < 60_000 && Geo.distance(last.fix, p) < 30))) continue // who stands still says so once a minute
                val mine = Told(p, exact, now, if (exact) 15_000 else 60_000); told[id] = mine
                try {
                    val told = decode<Every>(server.post("/api/cases/$id/here") { put("lat", if (exact) p.lat else roughly(p.lat)); put("lng", if (exact) p.lng else roughly(p.lng)) }); val every = told.every ?: continue
                    mine.pace = every
                    if (exact == (id in way) && exact != (told.going ?: (every < 60_000))) askWay(id) // they answered on another device
                } catch (e: ApiError) {
                    if (!e.temporary) { keep(ready - id, way - id); toast = t(e.message, e.params) }
                    else if (e.code != null) mine.pace = (minOf(120_000, maxOf(e.wait ?: 0, (last?.pace ?: 15_000) * 2)) * Random.nextDouble(0.85, 1.15)).toLong() // it is busy
                }
            }
        } finally { telling = false }
    }
    /** Sends what is urgent. Returns whether all of it has arrived. */
    private suspend fun call(): Boolean {
        val refused = withContext(Dispatchers.IO) { urgent.flush(server, who) }
        for (e in refused) toast = t("A saved report could not be sent: {error}", "error" to t(e))
        noticed()
        listen()
        return !unheard // one that was refused stays too
    }
    /** Signed out from another device. What waits here stays, and the screen says who has to sign in. */
    private suspend fun noticed() {
        if (!urgent.signedOut && !outbox.signedOut) return
        try { me = get("/api/me"); remember(); urgent.signedOut = false; outbox.signedOut = false } catch (_: ApiError) {}
    }
    /** Looks what is still on the phone. */
    private suspend fun listen() {
        val (all, going) = withContext(Dispatchers.IO) { urgent.all() to urgent.count(who) }
        unheard = all > 0; stuck = all > 0 && going == 0
        asleep = if (withContext(Dispatchers.IO) { urgent.asleep(who) }) Ask.SIGN_IN else if (going > 0 && online && !known) Ask.JOIN else null
    }
    fun dismiss() = launch { withContext(Dispatchers.IO) { urgent.dismiss(who) }; listen() }
    fun forget() = launch { withContext(Dispatchers.IO) { walks.forget(who); outbox.forget(who); films.forget(who) }; left = false }
    @Serializable private data class Needs(val needs: List<Need> = emptyList())
    private suspend fun askWay(id: String) {
        val order = try { get<Needs>("/api/cases/$id").needs.firstOrNull { it.mine?.status == "accepted" }?.mine?.id } catch (_: ApiError) { return }
        keep(way = if (order == null) way - id else way + (id to order))
    }
    private suspend fun sync() {
        // A finished walk goes at once and whole, before the phone puts the app to sleep. Only a server that refused is left in peace.
        if (System.currentTimeMillis() - lastUpload >= maxOf(walks.pause, if (walk == null) 0L else maxOf(walks.every - 2000, if (saving) 58_000L else 0L))) {
            lastUpload = System.currentTimeMillis()
            if (saving) Walking.now?.stay(10_000)
            val battery = app.getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY).takeIf { it in 0..100 }
            val result = withContext(Dispatchers.IO) { walks.upload(server, battery, who) }
            if (result is WalkStore.Outcome.SignedOut) try { me = get("/api/me"); remember() } catch (_: ApiError) {} // from another device
            if (result is WalkStore.Outcome.Rejected) {
                if (walks.current == null && walk != null) stopped()
                toast = t("Tracking stopped: {error}", "error" to t(result.why))
            }
        }
        for (e in withContext(Dispatchers.IO) { outbox.flush(server, who) }) toast = t("A saved report could not be sent: {error}", "error" to t(e))
        noticed()
        // The search was loaded before this walk had a number, and nobody is somebody else on their own map.
        val own = walks.current?.sid; val l = live
        if (own != null && l != null && walk?.caseId == l.info.id && own !in l.mine) live = l.copy(mine = l.mine + own)
        val (w, u) = withContext(Dispatchers.IO) { walks.waiting(who) to outbox.count(who) + films.count(who) }
        waiting = w; unsent = u
        left = withContext(Dispatchers.IO) { walks.left(who) || outbox.left(who) || films.left(who) }
        if (u > 0 && following?.isActive != true) following = scope.launch {
            if (withContext(Dispatchers.IO) { outbox.count(who) + urgent.count(who) } > 0) return@launch // the report first
            for (e in withContext(Dispatchers.IO) { films.flush(server, who) }) toast = t("A saved report could not be sent: {error}", "error" to t(e))
            unsent = withContext(Dispatchers.IO) { outbox.count(who) + films.count(who) }
        }
    }
    private var following: kotlinx.coroutines.Job? = null
}
