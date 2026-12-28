package core

import kotlin.math.*
import kotlinx.serialization.Serializable

/**
 * An area while it is being marked: a rectangle that can be turned, a circle, or corners set one by one.
 * The server only knows outlines, so in the end each of them is one. Lengths in meters, the angle clockwise from north in degrees.
 */
@Serializable data class Outline(val kind: Kind, val lat: Double, val lng: Double, val width: Double, val height: Double, val angle: Double = 0.0, val corners: List<List<Double>> = emptyList()) {
    enum class Kind { BOX, CIRCLE, FREE }
    /** Something to pull. `middle` moves everything, `turn` turns a rectangle, `edge` is the radius, a number is a corner. */
    data class Handle(val id: String, val lat: Double, val lng: Double)

    val radius get() = width / 2
    val km2 get() = when (kind) {
        Kind.BOX -> width * height / 1e6
        Kind.CIRCLE -> PI * radius * radius / 1e6
        Kind.FREE -> { val p = corners.map(::plane); abs(p.indices.sumOf { val (ax, ay) = p[it]; val (bx, by) = p[(it + 1) % p.size]; ax * by - bx * ay }) / 2e6 }
    }
    val tooLarge get() = km2 > LARGEST
    val ready get() = fits(LARGEST)
    fun fits(most: Double) = polygon.size > 2 && km2 <= most

    val polygon: List<List<Double>> get() = when (kind) {
        Kind.BOX -> SIGNS.map { (x, y) -> place(turned(x * width / 2, y * height / 2)) }
        Kind.CIRCLE -> (0 until 48).map { val a = it * PI / 24; place(radius * sin(a) to radius * cos(a)) }
        Kind.FREE -> corners
    }
    val handles: List<Handle> get() {
        fun at(id: String, p: Pair<Double, Double>) = place(p).let { Handle(id, it[0], it[1]) }
        val some = if (kind == Kind.CIRCLE) emptyList() else polygon.mapIndexed { i, p -> Handle("$i", p[0], p[1]) }
        return when (kind) {
            Kind.BOX -> some + at("turn", turned(0.0, height / 2 + max(width, height) * 0.25)) + at("middle", 0.0 to 0.0)
            Kind.CIRCLE -> listOf(at("edge", radius to 0.0), at("middle", 0.0 to 0.0))
            Kind.FREE -> some
        }
    }
    /** A rectangle and a circle become each other where they are. Corners always start from nothing. */
    fun becoming(to: Kind) = if (kind == Kind.FREE || to == Kind.FREE) null else start(to, lat, lng, width)
    fun moved(id: String, toLat: Double, toLng: Double): Outline {
        val (x, y) = plane(listOf(toLat, toLng))
        return when (id) {
            "middle" -> copy(lat = toLat, lng = toLng)
            "edge" -> max(20.0, 2 * hypot(x, y)).let { copy(width = it, height = it) }
            "turn" -> { val a = atan2(x, y) * 180 / PI; val straight = Math.round(a / 90) * 90.0; copy(angle = if (abs(a - straight) < 3) straight else a) } // straight is easy to hit
            else -> {
                val i = id.toIntOrNull() ?: return this
                if (kind == Kind.FREE) return if (i in corners.indices) copy(corners = corners.toMutableList().also { it[i] = listOf(toLat, toLng) }) else this
                // The opposite corner stays where it is.
                val (sx, sy) = SIGNS[i]; val still = turned(-sx * width / 2, -sy * height / 2); val d = back(x - still.first, y - still.second)
                val w = max(20.0, d.first * sx); val h = max(20.0, d.second * sy); val half = turned(sx * w / 2, sy * h / 2); val q = place(still.first + half.first to still.second + half.second)
                copy(lat = q[0], lng = q[1], width = w, height = h)
            }
        }
    }
    fun plus(lat: Double, lng: Double) = if (kind == Kind.FREE && corners.size < 100) copy(corners = corners.plusElement(listOf(lat, lng))) else this
    fun undone() = copy(corners = corners.dropLast(1))

    // A plane around the middle, x to the east and y to the north.
    private fun plane(p: List<Double>) = (p[1] - lng) * DEGREE * cos(lat * PI / 180) to (p[0] - lat) * DEGREE
    private fun place(p: Pair<Double, Double>) = listOf(lat + p.second / DEGREE, lng + p.first / (DEGREE * cos(lat * PI / 180)))
    private fun turned(x: Double, y: Double) = (angle * PI / 180).let { a -> x * cos(a) + y * sin(a) to y * cos(a) - x * sin(a) }
    private fun back(x: Double, y: Double) = (angle * PI / 180).let { a -> x * cos(a) - y * sin(a) to y * cos(a) + x * sin(a) }

    companion object {
        const val LARGEST = 10.0 // km², as on the server: ground to search
        const val WIDEST = 100.0 // and anything else
        /** A circle around a place that somebody reported. */
        fun around(lat: Double, lng: Double, radius: Double) = start(Kind.CIRCLE, lat, lng, radius * 2).polygon
        private const val DEGREE = 6371008.8 * PI / 180
        private val SIGNS = listOf(-1.0 to 1.0, 1.0 to 1.0, 1.0 to -1.0, -1.0 to -1.0)
        /** `size`: how large it should be at first, in meters. */
        fun start(kind: Kind, lat: Double, lng: Double, size: Double): Outline { val w = Math.round(size.coerceIn(40.0, 2500.0)).toDouble(); return Outline(kind, lat, lng, w, if (kind == Kind.BOX) Math.round(w * 0.7).toDouble() else w) }
    }
}
