package core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable data class Me(val id: String? = null, val name: String? = null, val email: String? = null, val phone: String? = null, val anon: Boolean = false, val terms: Boolean = false,
    val verified: Boolean = false, val admin: Boolean = false, val avatar: String? = null)
@Serializable data class Config(val terms: String, val mail: Boolean = false, val found: Int? = null, val push: Push? = null, val grid: Double? = null,
    val traits: List<Trait> = emptyList(), val sources: List<Trait> = emptyList()) {
    @Serializable data class Push(val android: Google? = null)
}
/** The Google project a server sends notifications with. These are addresses, not secrets. */
@Serializable data class Google(val projectId: String, val appId: String, val apiKey: String, val senderId: String)
/** A chip for the missing person, or who says that they may be dangerous (without a group). */
@Serializable data class Trait(val id: String, val label: String, val group: String? = null)
/** Why somebody may be dangerous. Only for the team. */
@Serializable data class Risk(val `is`: List<String> = emptyList(), val by: String = "police", val out: Boolean = false) {
    companion object {
        /** Something of one's own in the list of chips, as the server keeps it. */
        fun with(own: String, list: List<String>): List<String> { val x = "own:" + own.trim().replace(Regex("\\s+"), " ").take(60).trim(); return if (x == "own:" || x in list) list else list + x }
    }
}
@Serializable data class Summary(
    val id: String, val name: String, val age: Int? = null, val photo: String? = null, val seen_at: Double, val seen_place: String = "", val status: String, val live: Int = 0,
    val listed: Boolean? = null, val deleted_t: Double? = null,
)
/** Anything the team wants to tell about somebody: a licence plate, a car, a bag. What it is about is not limited. */
@Serializable data class Fact(val label: String = "", val value: String = "", val photo: String? = null, val staff: Boolean = false) {
    val empty get() = label.isBlank() && value.isBlank() && photo == null
    val ready get() = empty || (label.isNotBlank() && (value.isNotBlank() || photo != null))
}
@Serializable data class Case(
    val id: String, val name: String, val age: Int? = null, val photo: String? = null, val description: String = "", val clothing: String = "", val health: String = "",
    val seen_place: String = "", val police_ref: String = "", val seen_at: Double, val seen_lat: Double, val seen_lng: Double, val notice: String? = null, val notice_t: Double? = null, val vague: Boolean = false, val status: String, val listed: Boolean? = null, val card: String? = null,
    /** Found alive, and this person helped: there are numbers to show. */
    val thanks: Boolean = false,
    val facts: List<Fact> = emptyList(),
    /** What the team decided about the map: on, off, must or team for each layer. A missing one is left to the app. */
    val layers: Map<String, String>? = null,
    /** What one has to know about them (for whoever may see their health), and what everybody is told to do because of it. */
    val traits: List<String> = emptyList(), val tell: List<String> = emptyList(),
    /** Somebody who may be dangerous. hold: volunteers are not to go out. risk: why, for the team. */
    val danger: Boolean = false, val hold: Boolean = false, val risk: Risk? = null,
)
/** What everybody did together. Anonymous helpers are only in the total. */
@Serializable data class Thanks(val mine: Mine, val total: Total, val people: List<Person> = emptyList()) {
    @Serializable data class Mine(val meters: Double, val ms: Double, val walks: Int, val reports: Int)
    @Serializable data class Total(val helpers: Int, val meters: Double, val ms: Double, val km2: Double, val reports: Int)
    @Serializable data class Person(val name: String, val avatar: String? = null, val meters: Double, val mine: Boolean = false)
}
/** Who sees what. 0: anyone, 1: joined volunteers, 2: volunteers approved by the team, 3: the team. */
@Serializable data class Settings(val place: Int, val health: Int, val people: Int, val ground: Int, val reports: Int, val chat: Int, val review: Boolean, val hide_closed: Boolean,
    /** `alive` or `dead`, once the search is closed. For the team only. */
    val outcome: String? = null) {
    /** The same as in `server/privacy.mjs`. */
    companion object {
        val open = Settings(0, 0, 0, 0, 0, 1, review = false, hide_closed = true)
        val balanced = Settings(0, 3, 1, 0, 1, 1, review = true, hide_closed = true)
        val protected = Settings(2, 3, 3, 2, 2, 2, review = true, hide_closed = true)
    }
}
/** What this person may see. The server has already removed the rest. */
@Serializable data class Can(val details: Boolean, val place: Boolean, val health: Boolean, val people: Boolean, val ground: Boolean, val reports: Boolean, val chat: Boolean, val direct: Boolean = false,
    /** Only for a visitor: whether joining would show searchers or reports. */ val join: Boolean = false)
@Serializable data class Pin(
    val id: String, val type: String, val status: String, val t: Double, val lat: Double? = null, val lng: Double? = null, val text: String? = null, val photo: String? = null,
    val author: String? = null, val mine: Boolean = false, val hidden: Boolean = false, val staff: Boolean = false, val quiet: Boolean = false,
    /** Of a find: `alive`, `dead` or `unsure`. Only the team and the sender get it. */
    val state: String? = null,
    /** Of the sender, for the organisers. */
    val phone: String? = null,
    /** How many similar ones were merged into it. For the team also who sent it, and the one it was merged into. */
    val same: Int = 0, val user_id: String? = null, val same_as: String? = null,
    /** Pictures and videos that came after it. */
    val files: List<String> = emptyList(),
) { val media get() = listOfNotNull(photo) + files }
/** How the team keeps the noise down. `slow`: seconds between two messages of one person; `reports`: from one person in an hour, 0 without a limit. */
@Serializable data class Rules(val team: Boolean = false, val slow: Int = 0, val reports: Int = 0, val pinned: Pinned? = null) {
    @Serializable data class Pinned(val id: String, val author: String? = null, val text: String? = null, val photo: String? = null, val lat: Double? = null, val lng: Double? = null, val t: Double)
}
/** Until when somebody may not write in the common chat, or send reports. The team gets everybody, others only themselves. */
@Serializable data class Mute(val user_id: String, val name: String? = null, val chat: Double = 0.0, val pins: Double = 0.0)
@Serializable data class Resource(val id: String, val kind: String, val title: String, val value: String, val staff: Boolean = false)
/** An area or a task: something one can take, finish or give back. */
@Serializable data class Job(val id: String, val status: String, val name: String? = null, val text: String? = null, val who: String? = null, val polygon: List<List<Double>>? = null, val mine: Boolean = false)
@Serializable data class Ground(val id: String, val status: String, val polygon: List<List<Double>>, val note: String? = null, val people: Int = 1, val t: Double? = null)
/** Marked by the team for anything but searching. `kind`: danger, closed, likely or base; newer ones may come. */
@Serializable data class Zone(val id: String, val kind: String, val name: String, val note: String? = null, val polygon: List<List<Double>>) {
    /** The phone warns whoever walks in. */
    val warns get() = kind == "danger" || kind == "closed"
    fun has(lat: Double, lng: Double) = polygon.size > 2 && polygon.all { it.size == 2 } && Geo.inside(lat, lng, polygon)
}
/** Somebody of the search as the organisers see them. No role: an ordinary volunteer. */
@Serializable data class Member(val user_id: String, val name: String, val role: String? = null, val avatar: String? = null, val phone: String? = null, val account: Int = 0)
@Serializable data class Help(val id: String, val text: String, val phone: String = "", val status: String, val name: String, val lat: Double, val lng: Double, val t: Double, val mine: Boolean = false,
    val ready: Boolean = false, val at_t: Double? = null, val order: Order? = null,
    /** Where they offered to help, and how far from there they go; without `km` anywhere. */ val base_lat: Double? = null, val base_lng: Double? = null, val km: Int? = null,
    /** The private conversation with them. Only the team gets it. */ val with: String? = null) {
    /** Where the team asked them to go. They decide every time. */
    @Serializable data class Order(val id: String, val text: String, val status: String, val lat: Double, val lng: Double, val t: Double, val need_id: String? = null)
    enum class Job { FREE, ASKED, MOVING }
    /** What somebody the team may send is doing; null: they may only be called. A finished or refused request leaves them free for the next one. */
    val job get() = if (!ready) null else when (order?.status) { "sent" -> Job.ASKED; "accepted" -> Job.MOVING; else -> Job.FREE }
}
/** What the team needs at a place. The server looks for people; several may go. */
@Serializable data class Need(val id: String, val kind: String = "", val text: String, val count: Int = 1, val lat: Double, val lng: Double, val status: String, val changed_t: Double, val mine: Mine? = null,
    /** How many said yes so far. Missing on an older server, where nobody can volunteer. */ val going: Int? = null,
    /** The outline, if it is about an area. `lat` and `lng` are its middle then. */ val polygon: List<List<Double>>? = null,
    /** Everybody who was asked. Only the team gets them. */ val people: List<Person> = emptyList()) {
    /** My own request. `others`: so many are going already. */
    @Serializable data class Mine(val id: String, val status: String, val checking: Boolean = false, val others: Int = 0)
    @Serializable data class Person(val id: String, val status: String, val name: String, val changed_t: Double, val until: Double? = null, val checking: Boolean = false, val avatar: String? = null, val phone: String? = null, val offer: String? = null,
        val lat: Double? = null, val lng: Double? = null, val at_t: Double? = null, val with: String? = null)
    fun people(status: String) = people.filter { it.status == status }
    /** Enough are going already, so one more is welcome but not needed. */
    val full get() = status == "taken" && (mine?.others ?: 0) > 0
}
/** A place as somebody who only waits tells it: to about a kilometre. */
fun roughly(x: Double) = Math.round(x * 100) / 100.0
@Serializable data class Message(val id: String, val text: String = "", val t: Double, val author: String? = null, val photo: String? = null, val role: String? = null, val mine: Boolean = false, val staff: Boolean = false, val lat: Double? = null, val lng: Double? = null, val user_id: String? = null)
/** A private message between the team and one helper. `with` is the conversation, `name` and `avatar` are the helper's, whoever wrote it. */
@Serializable data class Direct(val id: String, val with: String, val name: String = "", val avatar: String? = null, val mine: Boolean = false, val team: Boolean = false, val author: String? = null, val text: String, val t: Double)
/** A private conversation, with its newest message. */
@Serializable data class Talk(val case: String, val case_name: String? = null, val with: String, val name: String = "", val avatar: String? = null, val team: Boolean = false, val text: String, val t: Double, val unread: Int = 0)
/** Something that was, or would have been, a notification. `status`: how it stands with a request, as in [Need.Mine], or `gone`. */
@Serializable data class Notice(val id: String, val case: String? = null, val case_name: String? = null, val topic: String, val title: String = "", val text: String, val t: Double, val read: Boolean = false, val urgent: Boolean = false,
    val order: String? = null, val status: String? = null, val pin: String? = null, /** So many are going already. */ val others: Int = 0, val about: About? = null) {
    /** What it opens. An older server does not say it, then the topic at least leads to the right list. */
    val target get() = about ?: pin?.let { About("pin", it) } ?: order?.let { About("order", it) } ?: About(when (topic) { "team" -> "join"; "tasks", "progress" -> "task"; "reports" -> "pin"; else -> "notice" })
}
/** What a notification is about: need, offer, pin, area, task, zone, ground, walk, join, team_chat, notice; order is my own request. */
@Serializable data class About(val kind: String, val id: String? = null) {
    companion object { /** As in a link: "need.abc". */ fun of(text: String) = text.split('.', limit = 2).takeIf { it[0].isNotEmpty() }?.let { About(it[0], it.getOrNull(1)) } }
}
/** What GET /api/me/notices answers. */
@Serializable data class Notices(val notices: List<Notice> = emptyList(), val unread: Unread = Unread(), val talks: List<Talk> = emptyList()) {
    @Serializable data class Unread(val notices: Int = 0, val messages: Int = 0) { val all get() = notices + messages }
}
@Serializable data class Stats(val live: Int, val helpers: Int, val cells: Int, val meters: Double)
@Serializable data class Searcher(val n: Int, val id: String, val lat: Double, val lng: Double, val meters: Double, val t: Double, val live: Boolean, val name: String? = null,
    // the rest is for the organisers
    val people: Int = 1, val user_id: String? = null, val phone: String? = null, val battery: Int? = null)

/** One search as this person may see it, kept up to date by the event stream. Immutable: every change makes a new one. */
data class Live(
    val info: Case, val can: Can, val role: String?, val mine: List<String>, val pins: List<Pin>, val resources: List<Resource>, val areas: List<Job>, val tasks: List<Job>,
    val grounds: List<Ground>, val messages: List<Message>, val stats: Stats, val searchers: List<Searcher>, val cells: Map<Cell, Int>,
    val team: List<Member> = emptyList(), val offers: List<Help> = emptyList(), val settings: Settings? = null,
    /** When each square was last walked, in milliseconds. */
    val walked: Map<Cell, Double> = emptyMap(),
    val needs: List<Need> = emptyList(),
    val direct: List<Direct> = emptyList(), val read: Map<String, Double> = emptyMap(),
    /** Into how many of ours, along one side, a square of the server is cut. 0: its grid does not fit on ours, so its ground is left out. */
    val split: Int = 1,
    val zones: List<Zone> = emptyList(),
    val rules: Rules? = null, val mutes: List<Mute> = emptyList(),
    /** The similar reports that were merged into another one, by its id. They are neither in `pins` nor on the map. */
    val merged: Map<String, List<Pin>> = emptyMap(),
) {
    private fun take(all: List<Pin>) = copy(pins = all.filter { it.same_as == null }, merged = all.filter { it.same_as != null }.groupBy { it.same_as!! })
    /** The report with this id, or the one it was merged into. */
    fun report(id: String?) = pins.firstOrNull { it.id == id } ?: merged.entries.firstOrNull { (_, l) -> l.any { it.id == id } }?.let { (into) -> pins.firstOrNull { it.id == into } }
    /** Until when this person is muted, if they are now. */
    fun muted(user: String?, what: (Mute) -> Double, at: Double = System.currentTimeMillis().toDouble()) = mutes.firstOrNull { it.user_id == user }?.let(what)?.takeIf { it > at }
    /** What the lists show with this filter. What I took on stays. One thing alone on the map is only pointed at, so the lists keep the rest. */
    fun seen(layers: Layers): Live {
        val on = layers.copy(only = layers.only?.takeIf { it.size != 1 }, opened = null)
        return copy(searchers = searchers.filter { on.shows(it.found) }, pins = pins.filter { on.shows(it.found) }, areas = areas.filter { it.mine || on.shows(it.found) }, tasks = tasks.filter { it.mine || on.shows(it.found) },
            zones = zones.filter { on.shows(it.found) }, needs = needs.filter { it.mine != null || on.shows(it.found) }, offers = offers.filter { it.mine || on.shows(it.found) })
    }
    /** The private conversations, the newest first. The team has one with every helper, a helper only their own. */
    val talks get() = direct.groupBy { it.with }.map { (with, list) ->
        val last = list.maxBy { it.t }
        Talk(info.id, info.name, with, last.name, last.avatar, last.team, last.text, last.t, list.count { !it.mine && it.team != staff && it.t > (read[with] ?: 0.0) })
    }.sortedByDescending { it.t }
    /** The common chat is off unless the team turned it on. The team can always read it, so for them the setting decides. */
    val chats get() = can.chat && (settings?.chat ?: 1) < 3
    /** Whether somebody else has written in the common chat, or in the team's, since I looked there. */
    fun news(staff: Boolean) = messages.any { it.staff == staff && !it.mine && it.t > (read[if (staff) "staff" else "chat"] ?: 0.0) }
    /** Read on this device or on another one. It never goes backwards. */
    fun seen(with: String, t: Double) = copy(read = read + (with to maxOf(t, read[with] ?: 0.0)))
    /** What I was asked to do: the one I said yes to, otherwise the newest. It does not take an offer to be asked. */
    val job get() = if (info.status != "active") null else needs.firstOrNull { it.mine?.status == "accepted" } ?: needs.firstOrNull { it.mine != null }
    /** Where somebody who was asked is, if the team knows it. */
    fun place(p: Need.Person): Pair<Double, Double>? = offers.firstOrNull { it.id == p.offer }?.let { it.lat to it.lng } ?: p.lat?.let { lat -> p.lng?.let { lat to it } }
    /** My offer, when the team may send me somewhere. */
    val duty get() = if (info.status == "active") offers.firstOrNull { it.mine && it.ready } else null
    /** The first screen of whoever is not asked for anything yet says first who is missing, and what the team has announced. */
    val briefs get() = info.status == "active" && !staff && job?.mine == null && duty == null
    /** Runs this search: admin or moderator. */
    val staff get() = role == "admin" || role == "moderator"
    /** Who offered help: free to be sent first, then who may only be called, who is busy, and who was called already. */
    /** Who can be sent to this place, the nearest first. `words`: a name, or what they offer. */
    fun free(lat: Double, lng: Double, words: String = "") = offers.filter { it.job == Help.Job.FREE && says(words, it.name, it.text) }.sortedBy { Geo.distance(lat, lng, it.lat, it.lng) }
    val helpers get() = offers.sortedWith(compareBy<Help> { when { it.job == Help.Job.FREE -> 0; it.job != null -> 2; it.status == "contacted" -> 3; else -> 1 } }.thenByDescending { it.t })

    @Serializable private data class Whole(
        val case: Case, val can: Can, val role: String? = null, val mine: List<String>, val pins: List<Pin>, val resources: List<Resource>, val areas: List<Job>,
        val tasks: List<Job>, val grounds: List<Ground>, val messages: List<Message>, val stats: Stats,
        val team: List<Member>? = null, val offers: List<Help>? = null, val needs: List<Need>? = null, val settings: Settings? = null, val direct: List<Direct>? = null, val read: Map<String, Double>? = null, val zones: List<Zone>? = null, val rules: Rules? = null, val mutes: List<Mute>? = null,
    )
    @Serializable private data class Moved(val t: Double, val set: List<Searcher>, val gone: List<Int>, val origin: List<Double>? = null, val at: List<Double>)
    @Serializable private data class Squares(val c: List<Int>)
    @Serializable private data class Gone(val id: String)
    @Serializable private data class Seen(val with: String, val t: Double)
    @Serializable private data class At(val id: String, val lat: Double, val lng: Double, val t: Double)

    /** Events of an unknown kind are ignored: a newer server may send more. */
    fun apply(event: String, data: String, at: Double = System.currentTimeMillis().toDouble()): Live = when (event) {
        "case" -> copy(info = decode(data))
        "pins" -> take(decode(data))
        "rules" -> copy(rules = decode(data))
        "mutes" -> copy(mutes = decode(data))
        "resources" -> copy(resources = decode(data))
        "areas" -> copy(areas = decode(data))
        "tasks" -> copy(tasks = decode(data))
        "grounds" -> copy(grounds = decode(data))
        "zones" -> copy(zones = decode(data))
        "team" -> copy(team = decode(data))
        "offers" -> copy(offers = decode(data))
        "offer-at" -> decode<At>(data).let { a -> copy(offers = offers.map { if (it.id == a.id) it.copy(lat = a.lat, lng = a.lng, at_t = a.t) else it }) }
        "needs" -> copy(needs = decode(data))
        "order-at" -> decode<At>(data).let { a -> copy(needs = needs.map { n -> if (n.people.none { it.id == a.id }) n else n.copy(people = n.people.map { if (it.id == a.id) it.copy(lat = a.lat, lng = a.lng, at_t = a.t) else it }) }) }
        "stats" -> copy(stats = decode(data))
        "searchers" -> copy(searchers = decode(data))
        "message" -> decode<Message>(data).let { m -> if (messages.any { it.id == m.id }) this else copy(messages = messages + m) }
        "unmessage" -> decode<Gone>(data).let { g -> copy(messages = messages.filter { it.id != g.id }) }
        "direct" -> decode<Direct>(data).let { m -> if (direct.any { it.id == m.id }) this else copy(direct = direct + m) }
        "undirect" -> decode<Gone>(data).let { g -> copy(direct = direct.filter { it.id != g.id }) }
        "read" -> decode<Seen>(data).let { seen(it.with, it.t) }
        "moved" -> {
            val m = decode<Moved>(data)
            val replaced = m.gone.toSet() + m.set.map { it.n }
            val moves = m.at.chunked(4).filter { it.size == 4 }.associateBy { it[0].toInt() }
            copy(searchers = (searchers.filter { it.n !in replaced } + m.set).map { s ->
                val a = moves[s.n]
                if (a == null || m.origin?.size != 2) s
                else s.copy(lat = (m.origin[0] + a[1]) / 1e5, lng = (m.origin[1] + a[2]) / 1e5, meters = a[3], t = m.t)
            })
        }
        "cells" -> {
            var x = 0; var y = 0
            val new = decode<Squares>(data).c.chunked(3).filter { it.size == 3 }.flatMap { (dx, dy, passes) -> x += dx; y += dy; ours(x, y, split).map { it to passes } }.toMap()
            copy(cells = cells + new, walked = walked + new.keys.associateWith { at })
        }
        else -> this
    }

    /** Ground covered by this phone shows at once, even without signal. */
    fun cover(list: List<Cell>) = if (list.isEmpty()) this else copy(cells = list.associateWith { 1 } + cells, walked = walked + now(list))
    private fun now(list: Collection<Cell>) = System.currentTimeMillis().toDouble().let { t -> list.associateWith { t } }

    companion object {
        fun load(whole: String, cells: String, searchers: String, grid: Double? = Geo.GRID): Live {
            val ratio = Geo.GRID / (grid ?: Geo.OLD_GRID); val split = if (ratio in 1.0..8.0 && ratio % 1 == 0.0) ratio.toInt() else 0
            val w = decode<Whole>(whole)
            val list = decode<List<List<Double>>>(cells).filter { it.size >= 3 }.flatMap { c -> ours(c[0].toInt(), c[1].toInt(), split).map { it to c } }
            return Live(w.case, w.can, w.role, w.mine, w.pins, w.resources, w.areas, w.tasks, w.grounds, w.messages, w.stats, decode(searchers),
                list.associate { (at, c) -> at to c[2].toInt() }, w.team.orEmpty(), w.offers.orEmpty(), w.settings,
                list.filter { it.second.size > 3 }.associate { (at, c) -> at to c[3] }, w.needs.orEmpty(), w.direct.orEmpty(), w.read.orEmpty(), split, w.zones.orEmpty(), w.rules, w.mutes.orEmpty()).take(w.pins)
        }
        private fun ours(x: Int, y: Int, split: Int) = if (split == 1) listOf(Cell(x, y)) else (0 until split).flatMap { a -> (0 until split).map { b -> Cell(x * split + a, y * split + b) } }
    }
}

/** Whether every word is in one of the texts. Accents and capitals don't matter: "dron" also finds "Drón". */
fun says(words: String, vararg texts: String): Boolean {
    fun plain(s: String) = java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD).replace(marks, "").lowercase()
    val all = plain(texts.joinToString(" "))
    return plain(words).split(' ').all { it in all }
}
private val marks = Regex("\\p{M}")

/** Somebody who may be dangerous is being looked for, and this person is a volunteer: they stay at home. */
val Live.held get() = info.hold && !staff

/** The area or task this person has taken, unless they were asked to go somewhere. */
val Live.own: Pair<String, Job>? get() = if (info.status != "active" || job != null) null
    else areas.firstOrNull { it.mine && it.status == "taken" }?.let { "areas" to it } ?: tasks.firstOrNull { it.mine && it.status == "taken" }?.let { "tasks" to it }
/** What this person has said yes to, if anything. */
val Live.taken: String? get() = job?.let { if (it.mine?.status == "accepted") it.found.key else null } ?: own?.second?.found?.key
/** Whoever has taken something on sees that, themselves, what is dangerous and where the base is. Everything else can wait. */
val Live.focus: Set<String>? get() = taken?.let { taken ->
    setOf(taken) + mine.map { "people $it" } + pins.filter { (it.type == "danger" || it.type == "meeting") && it.status != "rejected" && it.status != "done" && !it.hidden }.map { it.found.key } +
        zones.filter { it.kind != "likely" }.map { it.found.key }
}

/** One thing the team has to decide. */
sealed class Decision(val key: String) {
    class Report(val pin: Pin) : Decision("pin ${pin.id}")
    class Request(val need: Need) : Decision("need ${need.id}")
    class Join(val member: Member) : Decision("join ${member.user_id}")
}
/** Everything that waits for the team, the most urgent first: a life, then a place nobody goes to, then what may lead to the missing person. */
val Live.decisions: List<Decision> get() {
    val open = pins.filter { it.status == "open" }.sortedByDescending { it.t }; val first = listOf("sos", "found"); val near = listOf("danger", "sighting")
    return first.flatMap { k -> open.filter { it.type == k } }.map(Decision::Report) + needs.filter { it.status == "open" }.sortedBy { it.changed_t }.map(Decision::Request) +
        (open.filter { it.type in near } + open.filter { it.type !in near && it.type !in first }).map(Decision::Report) + team.filter { it.role == "pending" }.map(Decision::Join)
}
