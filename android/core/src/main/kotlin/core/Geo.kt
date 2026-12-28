package core

import kotlin.math.*
import kotlinx.serialization.Serializable

/** One GPS point. `t` is in milliseconds since 1970, `acc` in meters. */
@Serializable data class Fix(val lat: Double, val lng: Double, val acc: Double, val t: Long)

data class Cell(val x: Int, val y: Int)

/** radius: how far a searcher sees to each side (m); maxSpeed: faster than this is travelling, not searching (m/s) */
@Suppress("EnumEntryName")
@Serializable enum class Mode(val label: String, val radius: Double, val maxSpeed: Double) {
    foot("On foot", 12.0, 4.0), dog("With a dog", 18.0, 5.0), bike("By bike", 10.0, 9.0), car("By car", 0.0, 14.0); // from a car nobody sees enough: a drive is on the route, but no ground counts

    /** Seconds between two positions when the battery has to last. Short enough that the strip stays whole. */
    val pause get() = when (this) { foot, dog -> 10; bike -> 6; car -> 4 }
    /** The same in km/h, for people. */
    val limit get() = Math.round(maxSpeed * 3.6).toInt()
}

/** The same rules as `public/geo.js`; `test/vectors/geo.json` checks that they agree. */
object Geo {
    const val GRID = 4194304.0
    /** Of servers that do not tell theirs yet. */
    const val OLD_GRID = 2097152.0
    private const val MAX_ACC = 40.0
    private const val MAX_GAP_S = 120.0
    private const val MAX_GAP_M = 250.0
    private const val EARTH = 6371008.8
    private const val RAD = PI / 180

    fun cell(lat: Double, lng: Double) = spot(lat, lng).let { (x, y) -> Cell(floor(x).toInt(), floor(y).toInt()) }
    /** The exact place, measured in squares. */
    private fun spot(lat: Double, lng: Double): Pair<Double, Double> {
        val s = sin(lat * RAD)
        return (lng / 360 + 0.5) * GRID to (0.5 - ln((1 + s) / (1 - s)) / (4 * PI)) * GRID
    }

    /** Fractional cells are allowed: (x - 0.5, y - 0.5) is the top left corner of a square. Returns lat, lng. */
    fun center(x: Double, y: Double) = atan(sinh(PI * (1 - 2 * (y + 0.5) / GRID))) / RAD to ((x + 0.5) / GRID - 0.5) * 360

    fun distance(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
        val h = sin((bLat - aLat) * RAD / 2).pow(2) + cos(aLat * RAD) * cos(bLat * RAD) * sin((bLng - aLng) * RAD / 2).pow(2)
        return 2 * EARTH * asin(min(1.0, sqrt(h)))
    }
    fun distance(a: Fix, b: Fix) = distance(a.lat, a.lng, b.lat, b.lng)

    private fun cellsAlong(a: Fix, b: Fix, radius: Double): List<Cell> {
        val meters = 2 * PI * EARTH * cos((a.lat + b.lat) / 2 * RAD) / GRID
        val p = spot(a.lat, a.lng); val q = spot(b.lat, b.lng); val r = max(radius / meters, 0.71)
        val dx = q.first - p.first; val dy = q.second - p.second; val len2 = dx * dx + dy * dy
        fun reach(a: Double, b: Double) = floor(min(a, b) - r).toInt()..floor(max(a, b) + r).toInt()
        return buildList {
            for (y in reach(p.second, q.second)) for (x in reach(p.first, q.first)) {
                val ox = x + 0.5 - p.first; val oy = y + 0.5 - p.second
                val t = if (len2 > 0) ((ox * dx + oy * dy) / len2).coerceIn(0.0, 1.0) else 0.0
                if (hypot(ox - t * dx, oy - t * dy) <= r) add(Cell(x, y))
            }
        }
    }

    fun inside(lat: Double, lng: Double, poly: List<List<Double>>): Boolean {
        var inside = false; var j = poly.lastIndex
        for (i in poly.indices) {
            val (yi, xi) = poly[i]; val (yj, xj) = poly[j]
            if ((yi > lat) != (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside
            j = i
        }
        return inside
    }
    /** Share of the polygon that has been covered, 0 to 1. */
    fun coverage(poly: List<List<Double>>, covered: (Cell) -> Boolean): Double {
        if (poly.size < 3 || poly.any { it.size != 2 }) return 0.0
        val a = cell(poly.maxOf { it[0] }, poly.minOf { it[1] }); val b = cell(poly.minOf { it[0] }, poly.maxOf { it[1] })
        var all = 0; var done = 0
        for (y in a.y..b.y) for (x in a.x..b.x) {
            val (lat, lng) = center(x.toDouble(), y.toDouble())
            if (inside(lat, lng, poly)) { all++; if (covered(Cell(x, y))) done++ }
        }
        return if (all == 0) 0.0 else done.toDouble() / all
    }

    /** Which squares count as searched, given two consecutive GPS points. */
    fun searchedCells(prev: Fix?, next: Fix, mode: Mode): List<Cell> {
        if (mode.radius == 0.0) return emptyList()
        if (prev == null || prev.acc > MAX_ACC || next.acc > MAX_ACC) return emptyList()
        val dt = (next.t - prev.t) / 1000.0; val d = distance(prev, next)
        if (dt <= 0 || dt > MAX_GAP_S || d > MAX_GAP_M || d / dt > mode.maxSpeed) return emptyList()
        return cellsAlong(prev, next, mode.radius)
    }

    /**
     * GPS wanders even on one spot, so distance only counts once somebody is clearly away from the last point it was counted from (the anchor).
     * `counted`: was the ground between the last two points searched? Returns the new anchor and the meters to add.
     */
    fun walked(anchor: Fix?, next: Fix, counted: Boolean): Pair<Fix, Double> {
        if (anchor == null || !counted) return next to 0.0
        val d = distance(anchor, next)
        return if (d >= maxOf(10.0, anchor.acc, next.acc)) next to d else anchor to 0.0
    }
}

/** Thins the GPS stream and adds up what one walk has covered. */
class Recorder(val mode: Mode) {
    var last: Fix? = null; private set
    var meters = 0.0; private set
    private var anchor: Fix? = null

    /** null: too close to the previous point to be worth keeping. */
    fun look(p: Fix): List<Cell>? {
        val l = last
        return if (l != null && p.t - l.t < 5000 && Geo.distance(l, p) < 8) null else Geo.searchedCells(l, p, mode)
    }
    fun keep(p: Fix, cells: List<Cell>) {
        last?.let {
            if (p.t > it.t) { val v = Geo.distance(it, p) / (p.t - it.t) * 1000; fast = v > mode.maxSpeed && maxOf(it.acc, p.acc) <= 40; speed = Math.ceil(v * 3.6).toInt() }
        }
        if (p.acc <= 100) { val end = path.lastOrNull()?.last(); path = if (end != null && p.t - end.t <= 120_000) path.dropLast(1).plusElement(path.last() + p) else path.plusElement(listOf(p)) }
        val (from, more) = Geo.walked(anchor, p, cells.isNotEmpty()); anchor = from; meters += more
        last = p
    }
    /** Where they went, fast or slow, in pieces: nobody knows the way over a gap. */
    var path = emptyList<List<Fix>>(); private set
    /** The last stretch was travelling, not searching. */
    var fast = false; private set
    /** Of the last stretch, km/h. */
    var speed = 0; private set
}
