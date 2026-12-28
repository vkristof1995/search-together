package app

import android.app.Application
import android.content.Context
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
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
    override fun onCreate() { super.onCreate(); loadTexts(this); Push.channels(this); model = Model(this) }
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
    /** Calls for help and finds. They must not wait behind a long walk or a big photo on a weak signal. */
    private val urgent = Outbox(File(app.filesDir, "urgent"), calls = true)

    var me by mutableStateOf<Me?>(null); private set
    /** The profile this phone used last. Known without signal too. */
    private val who get() = me?.id ?: saved.getString("who", null)
    val known get() = who != null
    private fun remember() = saved.edit().putString("who", me?.id).apply()
    private var terms = ""
    /** The server can send e-mail. */
    var mail by mutableStateOf(false); private set
    /** An invitation that waits until the person has a name or an account. */
    private var invitation: String? = null
    /** The link somebody uses to choose a new password. */
    var reset = ""; private set
    private val saved = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
    var layers by mutableStateOf(saved.getString("layers", null)?.let { runCatching { json.decodeFromString<Layers>(it) }.getOrNull() } ?: Layers()); private set
    fun show(l: Layers) { layers = l; saved.edit().putString("layers", json.encodeToString(l)).apply() }
    var list by mutableStateOf(emptyList<Summary>()); private set
    var loaded by mutableStateOf(false); private set
    var found by mutableStateOf<Int?>(null); private set // people found so far, on the whole site
    /** Whether the server can reach Android phones, and whether this one is signed up. */
    var canPush by mutableStateOf(false); private set
    var pushOn by mutableStateOf(saved.getBoolean("push", false)); private set
    private var pushedFor: String? = null
    var live by mutableStateOf<Live?>(null); private set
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
    private var lastUpload = 0L
    private var stream: Job? = null
    /** Searches whose team may send this person somewhere, and so sees where they are. Remembered, because it goes on until it is turned off. */
    var duty by mutableStateOf(saved.getStringSet("duty", null).orEmpty().toSet()); private set
    var askPlace by mutableStateOf(false); private set
    private var told: Fix? = null; private var toldAt = 0L; private var pace = 15_000L; private var telling = false
    /** How closely the place is followed: exact while walking, good while on the way, and easy on the battery while waiting. */
    enum class Care { WALK, WAY, WAIT }
    val care get() = if (walk != null || walks.current != null) Care.WALK else if (duty.isEmpty()) null else if (live?.duty?.job == Help.Job.MOVING) Care.WAY else Care.WAIT
    private var running: Care? = null
    private var visible = false
    /** Alarms this person has put away. */
    var muted by mutableStateOf(emptySet<String>())
    /** What Ctrl and a letter does on the screen that is open. Returns whether it did something. */
    var keys: (Int) -> Boolean = { false }
    val fixes = Channel<Fix>(Channel.UNLIMITED)

    val joined get() = me?.id != null

    init {
        // A message can start the process without a screen, so Google's part has to be ready before the server answers.
        saved.getString("google", null)?.let { g -> runCatching { Push.prepare(app, json.decodeFromString<Google>(g)) } }
        scope.launch {
            resumeWalk()
            scope.launch { for (p in fixes) take(p) } // one consumer, so the points stay in order
            scope.launch { while (true) { call(); delay(5000) } }
            while (true) { sync(); tellTeam(); if (visible && (me == null || (!online && caseId == null))) refresh(); delay(8000) }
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
    fun launch(work: suspend Model.() -> Unit) { scope.launch { work() } }

    suspend fun refresh() {
        online = try {
            val c = get<Config>("/api/config"); terms = c.terms; mail = c.mail; found = c.found
            me = get("/api/me"); remember()
            list = get("/api/overview")
            if (joined && me?.terms == false && asking == null && walk == null) asking = Ask.TERMS // nothing would be accepted from them until then
            canPush = c.push?.android?.let { g -> runCatching { Push.prepare(app, g); saved.edit().putString("google", json.encodeToString(g)).apply() }.isSuccess } == true
            if (pushOn && canPush && me?.id != null) launch { if (pushedFor != me?.id || !stillOn()) renewPush() } // every new sign-in, registering too, ends the subscription of the old one
            true
        } catch (_: ApiError) { false }
        loaded = true
    }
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
        server.post("/api/me/push") { put("kind", "android"); put("address", address); put("lang", language) }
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
        if (walk == null && withContext(Dispatchers.IO) { walks.waiting(who) + outbox.count(who) + urgent.count(who) } == 0) return false
        toast = t("Finish your search and wait until it is uploaded.")
        return true
    }
    suspend fun signOut() { if (busy()) return; for (id in duty) available(false, id); attempt { server.post("/api/logout") }; leave() }
    suspend fun upload(photo: ByteArray): String = json.parseToJsonElement(server.send("POST", "/api/photos", photo)).jsonObject["photo"]!!.jsonPrimitive.content
    suspend fun acceptTerms() = attempt {
        terms = get<Config>("/api/config").terms // they may have changed while the app was open
        me = decode(server.post("/api/me/terms") { put("terms", terms) })
        launch { sync() } // what has been waiting for this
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
        if (ok) { keepDuty(emptySet()); refresh() }
        return ok
    }

    // one search

    fun open(id: String) {
        stream?.cancel()
        if (caseId != id) live = null
        caseId = id
        stream = scope.launch { follow(id) }
    }
    fun leave() { stream?.cancel(); live = null; caseId = null; launch { refresh() } }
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
        if (parts[0] == "s") visit(parts[1])
        if (parts[0] == "join") launch { useLink(parts[1]) }
    }
    /** Accepts the address of a search or an invitation, as it was copied from a message. */
    fun use(text: String): Boolean {
        val (kind, code) = Regex("/(s|join)/([\\w-]+)").find(text)?.destructured ?: return false
        if (kind == "s") visit(code) else launch { useLink(code) }
        return true
    }
    /** Whoever is out searching stays in their own search, so that their reports and calls for help reach the right team. */
    private fun visit(id: String) { if (walk == null || walk?.caseId == id) open(id) else toast = t("You are still searching for {name}.", "name" to (live?.info?.name ?: t("somebody"))) }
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

    private suspend fun load(id: String): Live = coroutineScope {
        val whole = async { server.send("GET", "/api/cases/$id") }
        val cells = async { server.send("GET", "/api/cases/$id/cells") }
        val people = async { server.send("GET", "/api/cases/$id/searchers") }
        val (a, b, c) = awaitAll(whole, cells, people)
        withContext(Dispatchers.Default) { recolor(Live.load(a, b, c)) }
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

    /** Connects first and loads after the first ping. Events wait in the stream meanwhile, so nothing is missed. */
    private suspend fun follow(id: String) {
        var tries = 0
        while (true) {
            var ready = false
            try {
                server.events(id).collect { (name, data) ->
                    if (!ready) { live = load(id); online = true; ready = true; tries = 0; followDuty() }
                    if (name == "reload") throw IOException("reload")
                    if (name == "alert") alerts++
                    val sent = live?.duty?.job
                    live = live?.apply(name, data)
                    // Whoever is on the way has to hear that they can turn round.
                    if (name == "offers" && (sent == Help.Job.ASKED || sent == Help.Job.MOVING) && live?.duty.let { it != null && it.order == null }) toast = t("The team called it off. You are not needed there any more.")
                    if (name == "offers" || name == "case") followDuty()
                }
            } catch (e: CancellationException) { throw e }
            // a search that is gone takes its walk with it
            catch (e: ApiError) { if (e.code == 404) { if (walk?.caseId == id) { withContext(Dispatchers.IO) { walks.finish() }; stopped() }; say(e); leave(); return }; if (e.code == null) online = false }
            catch (e: IOException) { if (e.message != "reload") online = false }
            if (live == null) try { live = load(id) } catch (_: ApiError) {} // the stream may be blocked where the rest works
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
    suspend fun send(kind: String, photo: ByteArray? = null, body: JsonObjectBuilder.() -> Unit) {
        val what = buildJsonObject(body); val now = kind == "pins" && what["type"]?.jsonPrimitive?.content in listOf("sos", "found")
        val id = (if (now) walk?.caseId else null) ?: caseId ?: return
        if (!attempt { withContext(Dispatchers.IO) { (if (now) urgent else outbox).add("/api/cases/$id/$kind", what, photo, who) } }) return
        if (now) {
            launch { if (call()) toast = t("Sent, thank you") }
            launch { delay(1500); listen() } // says so while it is still trying
            return
        }
        launch { 
            sync(); if (unsent == 0) return@launch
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
        recorder = Recorder(mode); meters = 0.0; gap = 0; gpsProblem = null
        runGps()
        sync()
    }
    suspend fun finish() {
        attempt { withContext(Dispatchers.IO) { walks.finish() } }
        val n = meters.toInt()
        stopped()
        sync()
        toast = if (waiting > 0) t("Thank you! Your track is on your phone and uploads once there is signal.") else t("Thank you! You searched {n} meters.", "n" to n)
    }
    private fun stopped() { walk = null; recorder = null; gpsProblem = null; runGps() }

    /** Android allows this only while the app is on screen. */
    private fun startService() {
        try { app.startForegroundService(Intent(app, Walking::class.java)) } catch (_: IllegalStateException) { gpsProblem = t("Location access is blocked. Allow it in Settings.") }
    }

    /** The app was closed or the phone restarted during a walk: go on, and be honest about the gap. */
    private suspend fun resumeWalk() {
        val w = walks.current ?: return
        val points = withContext(Dispatchers.IO) { walks.points(w) }
        gap = ((System.currentTimeMillis() - (points.lastOrNull()?.t ?: w.started)) / 60_000).toInt()
        if (gap > 12 * 60) { withContext(Dispatchers.IO) { walks.finish() }; return } // nobody walks on the next day without noticing
        val r = replay(w.mode, points).first
        recorder = r; meters = r.meters; walk = w
        if (caseId != w.caseId) if (visible) open(w.caseId) else caseId = w.caseId // a link may have opened another one in the meantime
        if (visible) runGps()
    }
    private suspend fun take(p: Fix) {
        if (walk == null && duty.isEmpty()) return
        position = p
        gpsProblem = if (has(Manifest.permission.ACCESS_FINE_LOCATION)) null else t("Precise location is off, so covered ground can’t be recorded. Turn it on in Settings.")
        launch { tellTeam() }
        if (walk == null) return
        val r = recorder ?: return
        val cells = r.look(p) ?: return
        try { withContext(Dispatchers.IO) { walks.add(p) } } catch (_: IOException) { gpsProblem = t("Server error"); return } // not on disk, so it does not count
        r.keep(p, cells)
        meters = r.meters
        if (walk?.caseId == caseId) live = live?.cover(cells)
        if (System.currentTimeMillis() - lastUpload > 8000) launch { sync() }
    }

    // available for the team

    private fun keepDuty(now: Set<String>) { duty = now; saved.edit().putStringSet("duty", now).apply(); runGps() }
    private fun has(p: String) = app.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    /** The offer in the open search decides. The question for permission comes here, right after the person has turned it on. */
    private fun followDuty() {
        val l = live ?: return; val id = l.info.id
        if (l.duty == null) { if (id in duty) keepDuty(duty - id) }
        else if (id !in duty) { keepDuty(duty + id); if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) askPlace = true }
        else runGps()
    }
    fun placeAnswered() {
        askPlace = false
        gpsProblem = if (has(Manifest.permission.ACCESS_FINE_LOCATION)) null else t(if (has(Manifest.permission.ACCESS_COARSE_LOCATION)) "Precise location is off, so covered ground can’t be recorded. Turn it on in Settings." else "Location access is blocked. Allow it in Settings.")
        running = null; runGps()
    }
    /** Turned on or off by the person. Turning it off also takes back what they had accepted. */
    suspend fun available(on: Boolean, id: String): Boolean {
        try { server.post("/api/cases/$id/available") { put("on", on) } }
        catch (e: ApiError) { if (on || e.temporary) { say(e); return false } } // otherwise the search or the offer is gone, so nobody sees it
        if (!on) keepDuty(duty - id)
        return true
    }
    private fun runGps() {
        val need = care
        if (need == running) return
        running = need
        if (need == null) { app.stopService(Intent(app, Walking::class.java)); position = null; gpsProblem = null; told = null }
        else if (need == Care.WALK || has(Manifest.permission.ACCESS_COARSE_LOCATION)) startService() else running = null
    }
    @Serializable private data class Every(val every: Long = 15_000)
    /** Only the newest place, and nothing is kept for later: an old one would be of no use to the team. Who stays where they are says so once a minute. */
    private suspend fun tellTeam() {
        val p = position ?: return; val now = System.currentTimeMillis(); val last = told
        if (p.acc >= 1000 || telling || now - toldAt < pace || (last != null && now - toldAt < 60_000 && Geo.distance(last, p) < 30)) return
        telling = true; told = p; toldAt = now
        try {
            for (id in duty) if (id != walk?.caseId) // the points of a walk tell the same
                try { pace = decode<Every>(server.post("/api/cases/$id/here") { put("lat", p.lat); put("lng", p.lng) }).every }
                catch (e: ApiError) { if (!e.temporary) { keepDuty(duty - id); toast = t(e.message, e.params) } }
        } finally { telling = false }
    }
    /** Sends what is urgent. Returns whether all of it has arrived. */
    private suspend fun call(): Boolean {
        val refused = withContext(Dispatchers.IO) { urgent.flush(server, who) }
        for (e in refused) toast = t("A saved report could not be sent: {error}", "error" to t(e))
        noticed()
        return listen() == 0 && refused.isEmpty()
    }
    /** Signed out from another device. What waits here stays, and the screen says who has to sign in. */
    private suspend fun noticed() {
        if (!urgent.signedOut && !outbox.signedOut) return
        try { me = get("/api/me"); remember(); urgent.signedOut = false; outbox.signedOut = false } catch (_: ApiError) {}
    }
    /** Looks what is still on the phone. Returns how many calls are still on their way. */
    private suspend fun listen(): Int {
        val (all, going) = withContext(Dispatchers.IO) { urgent.all() to urgent.count(who) }
        unheard = all > 0; stuck = all > 0 && going == 0
        asleep = if (withContext(Dispatchers.IO) { urgent.asleep(who) }) Ask.SIGN_IN else if (going > 0 && online && !known) Ask.JOIN else null
        return going
    }
    fun dismiss() = launch { withContext(Dispatchers.IO) { urgent.dismiss(who) }; listen() }
    fun forget() = launch { withContext(Dispatchers.IO) { walks.forget(who); outbox.forget(who) }; left = false }
    private suspend fun sync() {
        if (System.currentTimeMillis() - lastUpload >= walks.every - 2000) {
            lastUpload = System.currentTimeMillis()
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
        val (w, u) = withContext(Dispatchers.IO) { walks.waiting(who) to outbox.count(who) }
        waiting = w; unsent = u
        left = withContext(Dispatchers.IO) { walks.left(who) || outbox.left(who) }
    }
}

/** What the map shows. Remembered on this phone. */
@Serializable data class Layers(val heat: Boolean = true, val recent: Boolean = false, val people: Boolean = true, val pins: Boolean = true, val jobs: Boolean = true, val rings: Boolean = false, val offers: Boolean = true)
