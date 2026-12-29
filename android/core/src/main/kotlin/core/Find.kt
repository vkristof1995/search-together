package core

/** What the map shows. The same names tell things apart on the map, in its filter and in the search. */
data class Layers(private val team: Map<String, String> = emptyMap(), private val own: Map<String, Boolean> = emptyMap(), /** Only these, for instance what was just found. The ground stays. */ val only: Set<String>? = null, /** Only what is in this outline. The ground stays. */ val area: List<List<Double>>? = null,
    /** What was opened last. It is always on the map, or nobody would see where the map went. */ val opened: String? = null) {
    /** What the team forces comes first, then what this person chose, then what the team suggests. */
    operator fun get(key: String): Boolean {
        val layer = key.takeWhile { it != '.' && it != ':' }
        return team[layer] == "must" || (own[key] ?: (key != layer || team[key] != "off"))
    }
    fun shows(x: Found) = x.calls || opened == x.key || x.within(area) && (only?.contains(x.key) ?: (this[x.sort] && x.tags.all { this[it] }))
    /** Whether a sign of the legend is lit: a whole layer, or one kind of report. */
    fun lit(key: String) = this[key.takeWhile { it != '.' && it != ':' }] && this[key]
    /** What has to be switched when that sign is tapped. From a layer that is off, only what was asked for comes back. */
    fun tapped(key: String): Map<String, Boolean> {
        val layer = key.takeWhile { it != '.' && it != ':' }
        if (key == layer || this[layer]) return mapOf(key to !lit(key))
        return parts[layer].orEmpty().map { it.first }.filter { '.' in it }.associateWith { it == key } + (layer to true)
    }
    /** Somebody chose to see less than there is. */
    val less get() = only != null || area != null || all.any { (key) -> !this[key] || parts[key].orEmpty().any { !this[it.first] } }

    companion object {
        val all = listOf("heat" to "Searched ground", "people" to "Searchers", "pins" to "Reports", "jobs" to "Tasks", "zones" to "Zones", "needs" to "Requests and who goes where", "offers" to "Offers of help")
        /** What can be told apart within a layer. With a dot: what it is; with a colon: how it stands. Something of a newer kind is always shown. */
        val parts = mapOf(
            "heat" to listOf("heat.app" to "Walked with the app", "heat.told" to "Searched without the app"),
            "people" to listOf("people:live" to "Connected", "people:lost" to "No signal"),
            "pins" to listOf("pins.sighting" to "Sighting", "pins.clue" to "Clue, object", "pins.camera" to "Camera", "pins.building" to "Checked building", "pins.danger" to "Danger", "pins.meeting" to "Meeting point", "pins.found" to "Found?", "pins.sos" to "Needs help", "pins.other" to "Other",
                "pins:open" to "To be checked", "pins:verified" to "Confirmed", "pins:done" to "Settled"),
            "jobs" to listOf("jobs:free" to "Free to take", "jobs:taken" to "Taken", "jobs:mine" to "You took it", "jobs:done" to "Done"),
            "zones" to listOf("zones.danger" to "Danger", "zones.closed" to "No entry", "zones.likely" to "Probably here", "zones.base" to "Meeting point"),
            "needs" to listOf("Dog", "Drone", "Search by boat", "Plane, helicopter", "Off-road vehicle", "Transport", "Accommodation", "Camera footage", "First aid", "Food", "Posters", "Phone calls", "On foot").map { "needs.$it" to it } +
                listOf("needs." to "Other", "needs:open" to "Nobody has taken it yet", "needs:taken" to "Taken", "needs:ways" to "Who goes where"),
            "offers" to listOf("offers:free" to "available", "offers:asked" to "Was asked", "offers:moving" to "On the way", "offers:call" to "Can only be called"),
        )
        private val names = parts.values.flatten().toMap() + ("pins:rejected" to "Ruled out")
        fun name(tag: String) = names[tag]
    }
}

/** Anything of a search that can be found: the layer it belongs to, and what tells it apart there. */
data class Found(val sort: String, val id: String, val tags: List<String>, val title: String = "", val text: String = "", val more: String = "", val lat: Double? = null, val lng: Double? = null,
    /** Where it is: one place, or the corners of an outline. */ val at: List<List<Double>> = emptyList()) {
    val key get() = "$sort $id"
    /** Whether any of it is in this outline. Without an outline everything is. */
    fun within(area: List<List<Double>>?): Boolean {
        if (area == null || area.size < 3) return true
        val p = at.filter { it.size == 2 }
        return p.any { Geo.inside(it[0], it[1], area) } || p.size > 2 && area.any { Geo.inside(it[0], it[1], p) }
    }
    /** Somebody calls for help. No filter hides it. */
    val calls get() = "pins.sos" in tags && ("pins:open" in tags || "pins:verified" in tags)
}
val Pin.found get() = Found("pins", id, listOf("pins.$type", "pins:$status"), at = if (lat != null && lng != null) listOf(listOf(lat, lng)) else emptyList())
val Searcher.found get() = Found("people", id, listOf(if (live) "people:live" else "people:lost"), at = listOf(listOf(lat, lng)))
val Job.found get() = Found("jobs", id, listOf(if (status == "done") "jobs:done" else if (mine) "jobs:mine" else "jobs:$status"), at = polygon.orEmpty())
val Zone.found get() = Found("zones", id, listOf("zones.$kind"), at = polygon)
val Need.found get() = Found("needs", id, listOf("needs.$kind", "needs:$status"), at = polygon ?: listOf(listOf(lat, lng)))
val Help.found get() = Found("offers", id, listOf(when (job) { Help.Job.FREE -> "offers:free"; Help.Job.ASKED -> "offers:asked"; Help.Job.MOVING -> "offers:moving"; null -> "offers:call" }), at = listOf(listOf(lat, lng)))

/** Everything with these words, in the order of [Layers.all], then the people of the search. `say` translates, so that the words of the screen are found too. */
fun Live.find(words: String, sort: String? = null, tag: String? = null, say: (String) -> String): List<Found> {
    val all = mutableListOf<Found>()
    fun add(x: Found, title: String?, text: String?, more: String? = null, lat: Double? = null, lng: Double? = null) {
        if (sort != null && sort != x.sort || tag != null && tag !in x.tags) return
        val tags = x.tags.mapNotNull(Layers::name).map(say)
        val first = title.orEmpty().ifEmpty { if (x.sort == "people") "" else tags.firstOrNull().orEmpty() }
        val y = x.copy(title = first, text = (listOf(text.orEmpty()) + tags).filter { it.isNotEmpty() && it != first }.joinToString(" · "), more = more.orEmpty(), lat = lat, lng = lng)
        if (says(words, y.title, y.text, y.more)) all += y
    }
    fun middle(p: List<List<Double>>?) = p.orEmpty().filter { it.size == 2 }.takeIf { it.isNotEmpty() }?.let { q -> q.map { it[0] }.average() to q.map { it[1] }.average() }
    for (s in searchers.sortedBy { !it.live }) add(s.found, s.name, null, s.phone, s.lat, s.lng)
    for (p in pins.sortedByDescending { it.t }) add(p.found, p.text, p.author, p.phone, p.lat, p.lng)
    for (j in areas + tasks) middle(j.polygon).let { at -> add(j.found, j.name ?: j.text, if (j.name == null) j.who else listOfNotNull(j.text, j.who).joinToString(" · "), null, at?.first, at?.second) }
    for (z in zones) middle(z.polygon).let { at -> add(z.found, z.name, z.note, null, at?.first, at?.second) }
    for (n in needs) add(n.found, n.text, null, n.people.joinToString(" ") { it.name }, n.lat, n.lng)
    for (o in helpers) add(o.found, o.name, o.text, o.phone, o.lat, o.lng)
    for (m in team) add(Found("team", m.user_id, emptyList()), m.name, null, m.phone)
    return all
}

/** Ready-made filters: what the team and the searchers look for most, one tap away. */
enum class Quick(val label: String) {
    WAITING("Waits for a decision"), FRESH("New in the last hour"), SILENT("No signal"), NEAR("Near me"), MINE("Mine"), DANGER("Dangerous places");
    companion object { fun of(staff: Boolean) = if (staff) listOf(WAITING, FRESH, SILENT) else listOf(NEAR, MINE, DANGER) }
}
/** What one of them leaves on the map. What is settled does not count. `me`: where this phone is. */
fun Live.quick(q: Quick, me: Pair<Double, Double>?, now: Double): List<Found> {
    val open = pins.filter { !it.hidden && it.status in listOf("open", "verified") }; val wanted = needs.filter { it.status != "done" }; val jobs = (areas + tasks).filter { it.status != "done" }
    return when (q) {
        Quick.WAITING -> open.filter { it.status == "open" }.map { it.found } + wanted.filter { it.status == "open" }.map { it.found }
        Quick.FRESH -> open.filter { now - it.t < 3_600_000 }.map { it.found } + wanted.filter { now - it.changed_t < 3_600_000 }.map { it.found }
        Quick.SILENT -> searchers.filter { !it.live }.map { it.found }
        Quick.MINE -> open.filter { it.mine }.map { it.found } + jobs.filter { it.mine }.map { it.found } + wanted.filter { it.mine?.status == "accepted" }.map { it.found } + searchers.filter { it.id in mine }.map { it.found }
        Quick.DANGER -> open.filter { it.type == "danger" }.map { it.found } + zones.filter { it.warns }.map { it.found }
        Quick.NEAR -> if (me == null) emptyList() else (open.map { it.found } + wanted.map { it.found } + jobs.filter { it.status == "open" }.map { it.found } + zones.map { it.found })
            .filter { x -> x.at.any { it.size == 2 && Geo.distance(it[0], it[1], me.first, me.second) < 2000 } }
    }.filter { it.at.isNotEmpty() }
}
