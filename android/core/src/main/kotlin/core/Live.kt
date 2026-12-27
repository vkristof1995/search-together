package core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable data class Me(val id: String? = null, val name: String? = null, val email: String? = null, val phone: String? = null, val anon: Boolean = false, val terms: Boolean = false)
@Serializable data class Config(val terms: String)
@Serializable data class Summary(
    val id: String, val name: String, val age: Int? = null, val photo: String? = null, val seen_at: Double, val seen_place: String = "", val status: String, val live: Int = 0,
)
@Serializable data class Case(
    val id: String, val name: String, val age: Int? = null, val photo: String? = null, val description: String = "", val clothing: String = "", val health: String = "",
    val seen_place: String = "", val police_ref: String = "", val seen_at: Double, val seen_lat: Double, val seen_lng: Double, val notice: String? = null, val vague: Boolean = false, val status: String,
)
/** What this person may see. The server has already removed the rest. */
@Serializable data class Can(val details: Boolean, val place: Boolean, val health: Boolean, val people: Boolean, val ground: Boolean, val reports: Boolean, val chat: Boolean)
@Serializable data class Pin(
    val id: String, val type: String, val status: String, val t: Double, val lat: Double? = null, val lng: Double? = null, val text: String? = null, val photo: String? = null,
    val author: String? = null, val mine: Boolean = false, val hidden: Boolean = false,
)
@Serializable data class Resource(val id: String, val kind: String, val title: String, val value: String)
/** An area or a task: something one can take, finish or give back. */
@Serializable data class Job(val id: String, val status: String, val name: String? = null, val text: String? = null, val who: String? = null, val polygon: List<List<Double>>? = null, val mine: Boolean = false)
@Serializable data class Ground(val id: String, val status: String, val polygon: List<List<Double>>)
@Serializable data class Message(val id: String, val text: String = "", val t: Double, val author: String? = null, val photo: String? = null, val role: String? = null, val mine: Boolean = false)
@Serializable data class Stats(val live: Int, val helpers: Int, val cells: Int, val meters: Double)
@Serializable data class Searcher(val n: Int, val id: String, val lat: Double, val lng: Double, val meters: Double, val t: Double, val live: Boolean, val name: String? = null)

/** One search as this person may see it, kept up to date by the event stream. Immutable: every change makes a new one. */
data class Live(
    val info: Case, val can: Can, val role: String?, val mine: List<String>, val pins: List<Pin>, val resources: List<Resource>, val areas: List<Job>, val tasks: List<Job>,
    val grounds: List<Ground>, val messages: List<Message>, val stats: Stats, val searchers: List<Searcher>, val cells: Map<Cell, Int>,
) {
    @Serializable private data class Whole(
        val case: Case, val can: Can, val role: String? = null, val mine: List<String>, val pins: List<Pin>, val resources: List<Resource>, val areas: List<Job>,
        val tasks: List<Job>, val grounds: List<Ground>, val messages: List<Message>, val stats: Stats,
    )
    @Serializable private data class Moved(val t: Double, val set: List<Searcher>, val gone: List<Int>, val origin: List<Double>? = null, val at: List<Double>)
    @Serializable private data class Squares(val c: List<Int>)
    @Serializable private data class Gone(val id: String)

    /** Events of an unknown kind are ignored: a newer server may send more. */
    fun apply(event: String, data: String): Live = when (event) {
        "case" -> copy(info = decode(data))
        "pins" -> copy(pins = decode(data))
        "resources" -> copy(resources = decode(data))
        "areas" -> copy(areas = decode(data))
        "tasks" -> copy(tasks = decode(data))
        "grounds" -> copy(grounds = decode(data))
        "stats" -> copy(stats = decode(data))
        "searchers" -> copy(searchers = decode(data))
        "message" -> decode<Message>(data).let { m -> if (messages.any { it.id == m.id }) this else copy(messages = messages + m) }
        "unmessage" -> decode<Gone>(data).let { g -> copy(messages = messages.filter { it.id != g.id }) }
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
            copy(cells = cells + decode<Squares>(data).c.chunked(3).filter { it.size == 3 }.map { (dx, dy, passes) -> x += dx; y += dy; Cell(x, y) to passes })
        }
        else -> this
    }

    /** Ground covered by this phone shows at once, even without signal. */
    fun cover(list: List<Cell>) = if (list.isEmpty()) this else copy(cells = list.associateWith { 1 } + cells)

    companion object {
        fun load(whole: String, cells: String, searchers: String): Live {
            val w = decode<Whole>(whole)
            return Live(w.case, w.can, w.role, w.mine, w.pins, w.resources, w.areas, w.tasks, w.grounds, w.messages, w.stats, decode(searchers),
                decode<List<List<Double>>>(cells).filter { it.size >= 3 }.associate { Cell(it[0].toInt(), it[1].toInt()) to it[2].toInt() })
        }
    }
}
