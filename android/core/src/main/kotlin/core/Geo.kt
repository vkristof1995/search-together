package core

import kotlin.math.*
import kotlinx.serialization.Serializable

/** One GPS point. `t` is in milliseconds since 1970, `acc` in meters. */
@Serializable data class Fix(val lat: Double, val lng: Double, val acc: Double, val t: Long)

data class Cell(val x: Int, val y: Int)

/** radius: how far a searcher sees to each side (m); maxSpeed: faster than this is travelling, not searching (m/s) */
@Suppress("EnumEntryName")
@Serializable enum class Mode(val label: String, val radius: Double, val maxSpeed: Double) {
    foot("On foot", 15.0, 4.0), dog("With a dog", 20.0, 5.0), bike("By bike", 10.0, 9.0), car("By car", 10.0, 14.0)
}

/** The same rules as `public/geo.js`; `test/vectors/geo.json` checks that they agree. */
object Geo {
    const val GRID = 2097152.0
    private const val MAX_ACC = 40.0
    private const val MAX_GAP_S = 120.0
    private const val MAX_GAP_M = 250.0
    private const val EARTH = 6371008.8
    private const val RAD = PI / 180

    fun cell(lat: Double, lng: Double): Cell {
        val s = sin(lat * RAD)
        return Cell(floor((lng / 360 + 0.5) * GRID).toInt(), floor((0.5 - ln((1 + s) / (1 - s)) / (4 * PI)) * GRID).toInt())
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
        val p = cell(a.lat, a.lng); val q = cell(b.lat, b.lng); val r = radius / meters; val pad = ceil(r).toInt()
        val dx = (q.x - p.x).toDouble(); val dy = (q.y - p.y).toDouble(); val len2 = dx * dx + dy * dy
        return buildList {
            for (y in min(p.y, q.y) - pad..max(p.y, q.y) + pad) for (x in min(p.x, q.x) - pad..max(p.x, q.x) + pad) {
                val ox = (x - p.x).toDouble(); val oy = (y - p.y).toDouble()
                val t = if (len2 > 0) ((ox * dx + oy * dy) / len2).coerceIn(0.0, 1.0) else 0.0
                if (hypot(ox - t * dx, oy - t * dy) <= max(r, 0.71)) add(Cell(x, y))
            }
        }
    }

    private fun inside(lat: Double, lng: Double, poly: List<List<Double>>): Boolean {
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
        if (prev == null || prev.acc > MAX_ACC || next.acc > MAX_ACC) return emptyList()
        val dt = (next.t - prev.t) / 1000.0; val d = distance(prev, next)
        if (dt <= 0 || dt > MAX_GAP_S || d > MAX_GAP_M || d / dt > mode.maxSpeed) return emptyList()
        return cellsAlong(prev, next, mode.radius)
    }
}

/** Thins the GPS stream and adds up what one walk has covered. */
class Recorder(val mode: Mode) {
    var last: Fix? = null; private set
    var meters = 0.0; private set

    /** null: too close to the previous point to be worth keeping. */
    fun look(p: Fix): List<Cell>? {
        val l = last
        return if (l != null && p.t - l.t < 5000 && Geo.distance(l, p) < 8) null else Geo.searchedCells(l, p, mode)
    }
    fun keep(p: Fix, cells: List<Cell>) { last?.let { if (cells.isNotEmpty()) meters += Geo.distance(it, p) }; last = p }
}
