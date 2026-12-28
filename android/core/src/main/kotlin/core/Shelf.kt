package core

import java.io.File
import java.net.URLEncoder

/**
 * What the server last said, in files, so that everything that was opened once can be opened without signal.
 * It belongs to one profile: whoever uses the phone next must not find it.
 */
class Shelf(private val dir: File, private val now: () -> Long = System::currentTimeMillis) {
    init { dir.mkdirs() }
    private fun file(key: String) = File(dir, URLEncoder.encode(key, "UTF-8"))
    private fun files() = dir.listFiles().orEmpty()

    /** A full phone only means that there is nothing to fall back on. */
    fun put(key: String, data: ByteArray) { runCatching { file(key).replace(data) } }
    fun put(key: String, text: String) = put(key, text.toByteArray())
    fun get(key: String): ByteArray? = file(key).let { f -> runCatching { f.readBytes() }.getOrNull() }
    fun text(key: String) = get(key)?.toString(Charsets.UTF_8)
    /** When it was saved. */
    fun at(key: String): Long? = file(key).lastModified().takeIf { it > 0 }
    fun clear() { for (f in files()) f.delete() }
    /** Personal details must not stay on a phone for ever, nor fill it. */
    fun prune(days: Int = 30, bytes: Long = 200_000_000) {
        var room = bytes
        for ((f, t) in files().map { it to it.lastModified() }.sortedByDescending { it.second }) { room -= f.length(); if (room < 0 || now() - t > days * 86_400_000L) f.delete() }
    }

    @Synchronized fun keep(id: String, whole: String, cells: String, searchers: String, grid: Double?) {
        forget(id) // nothing of the old state may mix with the new one
        put("$id cells", cells); put("$id searchers", searchers); put("$id grid", "${grid ?: Geo.OLD_GRID}")
        put("$id whole", whole)
    }
    /** What happened since. false: it has become too long, load the search again. */
    @Synchronized fun note(id: String, event: String, data: String): Boolean {
        if (event !in kept) return true
        val f = file("$id news")
        runCatching { f.appendText("${now()} $event $data\n") }
        return f.length() < LONGEST
    }
    /** The search as this phone last saw it, and when that was. */
    @Synchronized fun search(id: String): Pair<Live, Long>? {
        val whole = text("$id whole") ?: return null; var at = at("$id whole") ?: return null
        var live = runCatching { Live.load(whole, text("$id cells")!!, text("$id searchers")!!, text("$id grid")?.toDoubleOrNull()) }.getOrNull() ?: return null
        for (line in text("$id news").orEmpty().lineSequence()) { // a line cut off by the end of the app is left out
            val p = line.split(' ', limit = 3); val t = p[0].toLongOrNull() ?: continue
            if (p.size == 3) runCatching { live = live.apply(p[1], p[2], t.toDouble()); at = t }
        }
        return live to at
    }
    @Synchronized fun forget(id: String) { for (x in listOf("whole", "cells", "searchers", "grid", "news")) file("$id $x").delete() }

    private companion object {
        /** What changes a search, except for the movement of people: that is old a minute later. */
        val kept = setOf("case", "pins", "resources", "areas", "tasks", "grounds", "team", "offers", "needs", "stats", "searchers", "message", "unmessage", "direct", "undirect", "read", "cells")
        const val LONGEST = 4_000_000
    }
}
