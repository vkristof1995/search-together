package core

import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import kotlin.random.Random

@Serializable data class Walk(
    val once: String, val caseId: String, val mode: Mode, val people: Int, val started: Long,
    val sid: String? = null, val done: Boolean = false,
    /** How many bytes of the points file the server has already received. */
    val sent: Long = 0,
    /** Whose walk it is. */
    val user: String? = null,
)

/** Written whole or not at all, so an empty battery cannot leave half a file. */
fun File.replace(data: ByteArray) {
    val tmp = File(path + ".tmp")
    FileOutputStream(tmp).use { it.write(data); it.fd.sync() }
    check(tmp.renameTo(this)) { "Could not write $name" }
}

/**
 * Longer after every refusal, and never the same for two phones, or thousands would come back in one moment. After two minutes a searcher
 * would soon count as lost. Without any answer it is most likely the signal, which may be back at once.
 */
fun pauseAfter(e: ApiError, times: Int, luck: Double = Random.nextDouble(0.85, 1.15)): Long {
    if (e.code == 401 || e.code == 428) return 0
    val most = if (e.code == null) 20_000L else 120_000L
    return ((e.wait ?: (5000L shl (minOf(times, 6) - 1))).coerceIn(1000, most) * luck).toLong()
}

/**
 * Walks on the phone's disk. Every point is appended to a file before anything else happens to it, so neither a
 * killed app nor an empty battery loses more than the last line. Each walk has a small `.json` and a `.points` file.
 */
class WalkStore(private val dir: File, private val now: () -> Long = System::currentTimeMillis) {
    sealed interface Outcome { data object Idle : Outcome; data object Later : Outcome; data object SignedOut : Outcome; data class Rejected(val why: String) : Outcome }

    private val walks: MutableList<Walk>
    private var out: FileOutputStream? = null
    private val sending = Mutex()
    @Volatile var every = 0L; private set
    /** So long nothing is sent after the server did not take the points. They wait on the disk and go together. */
    @Volatile var pause = 0L; private set
    private var refused = 0

    init {
        dir.mkdirs()
        walks = dir.listFiles { f -> f.extension == "json" }.orEmpty()
            .mapNotNull { runCatching { json.decodeFromString<Walk>(it.readText()) }.getOrNull() }.sortedBy { it.started }.toMutableList()
    }

    private fun file(w: Walk, ext: String) = File(dir, "${w.once}.$ext")
    private fun save(w: Walk) = file(w, "json").replace(json.encodeToString(w).toByteArray())
    @Synchronized private fun update(once: String, change: (Walk) -> Walk) {
        val i = walks.indexOfFirst { it.once == once }
        if (i >= 0) { walks[i] = change(walks[i]); save(walks[i]) }
    }
    /** A walk of somebody else who used this phone waits until they are back. */
    @Synchronized private fun first(user: String?) = walks.firstOrNull { it.user == null || it.user == user }

    val current: Walk? @Synchronized get() = walks.lastOrNull { !it.done }

    @Synchronized fun start(caseId: String, mode: Mode, people: Int, user: String? = null): Walk {
        finish()
        val w = Walk(onceKey(), caseId, mode, people, now(), user = user)
        file(w, "points").writeBytes(ByteArray(0))
        save(w)
        walks += w
        return w
    }

    @Synchronized fun add(p: Fix) {
        val w = current ?: return
        val o = out ?: FileOutputStream(file(w, "points"), true).also {
            out = it
            // A line cut in half by an empty battery must not swallow the next one.
            if (file(w, "points").length() > 0) it.write('\n'.code)
        }
        o.write((json.encodeToString(p) + "\n").toByteArray())
        o.fd.sync()
    }

    @Synchronized fun finish() {
        val w = current ?: return
        out?.close(); out = null
        update(w.once) { it.copy(done = true) }
    }

    fun points(w: Walk) = read(w, 0, Int.MAX_VALUE).first

    /** Number of points the server does not have yet. */
    fun waiting(user: String? = null): Int { val all = synchronized(this) { walks.filter { it.user == null || it.user == user } }; return all.sumOf { read(it, it.sent, Int.MAX_VALUE).first.size } }

    /** Whether a walk of somebody else is still here. */
    @Synchronized fun left(user: String?) = walks.any { it.user != null && it.user != user }
    /** Deletes what somebody left here who can't, or won't, sign in again. */
    @Synchronized fun forget(user: String?) { for (w in walks.filter { it.user != null && it.user != user }) remove(w.once) }

    private fun read(w: Walk, from: Long, max: Int): Pair<List<Fix>, Long> {
        val f = file(w, "points")
        if (!f.exists() || f.length() <= from) return emptyList<Fix>() to from
        val data = RandomAccessFile(f, "r").use { r -> r.seek(from); ByteArray((r.length() - from).toInt()).also(r::readFully) }
        val points = mutableListOf<Fix>(); var start = 0
        while (points.size < max) {
            var i = start
            while (i < data.size && data[i] != '\n'.code.toByte()) i++
            if (i >= data.size) break
            runCatching { json.decodeFromString<Fix>(String(data, start, i - start)) }.getOrNull()?.let(points::add)
            start = i + 1
        }
        return points to from + start
    }

    @Serializable private data class Started(val id: String)
    @Serializable private data class Answer(val every: Long = 0)

    /** Uploads the walks in the order they were made. Safe to call at any time and as often as you like. */
    suspend fun upload(server: Server, battery: Int?, user: String? = null): Outcome {
        if (!sending.tryLock()) return Outcome.Idle
        try {
            while (true) {
                val once = first(user)?.once ?: return Outcome.Idle
                try {
                    val f = first(user)!!
                    if (f.sid == null) {
                        val s = decode<Started>(server.post("/api/cases/${f.caseId}/sessions") {
                            put("mode", f.mode.name); put("people", f.people); put("once", f.once); put("late", maxOf(0, now() - f.started))
                        })
                        update(once) { it.copy(sid = s.id) }
                    }
                    while (true) {
                        val w = first(user)!!
                        val (points, end) = read(w, w.sent, 400)
                        if (points.isEmpty()) break
                        val a = decode<Answer>(server.post("/api/sessions/${w.sid}/points") {
                            put("now", now()); put("battery", battery); put("points", json.encodeToJsonElement(points))
                        })
                        every = minOf(a.every, 120_000); pause = 0; refused = 0
                        update(once) { it.copy(sent = end) }
                    }
                    val w = first(user)!!
                    if (!w.done) return Outcome.Idle
                    if (read(w, w.sent, 1).first.isNotEmpty()) continue // points that arrived in the meantime
                    server.post("/api/sessions/${w.sid}/stop")
                    remove(once)
                } catch (e: ApiError) {
                    if (e.code == 401) return Outcome.SignedOut
                    if (e.temporary) { refused++; pause = pauseAfter(e, refused); return Outcome.Later }
                    remove(once)
                    return Outcome.Rejected(e.message)
                } catch (e: java.io.IOException) { return Outcome.Later } // the disk is full, for example
            }
        } finally { sending.unlock() }
    }

    @Synchronized private fun remove(once: String) {
        val w = walks.firstOrNull { it.once == once } ?: return
        if (!w.done) { out?.close(); out = null }
        file(w, "json").delete(); file(w, "points").delete()
        walks.remove(w)
    }
}

/** MP4 and MOV files say so in their first bytes. */
fun isVideo(d: ByteArray) = d.size > 12 && String(d, 4, 4, Charsets.ISO_8859_1) == "ftyp"

/** Reports and messages. Everything is written to disk first and removed when the server has it. `calls`: for calls for help and finds. */
class Outbox(private val dir: File, private val calls: Boolean = false, private val patience: Long = 20_000, private val now: () -> Long = System::currentTimeMillis) {
    @Serializable private data class Item(val path: String, val body: JsonObject, val at: Long, val photo: Boolean, val user: String? = null, val refused: Boolean = false)
    private val lock = Mutex(); private val help = Mutex(); private var count = 0
    /** The server did not know who is sending: signed out from another device. */
    @Volatile var signedOut = false
    init { dir.mkdirs() }

    private fun files() = dir.listFiles { f -> f.extension == "json" }.orEmpty().sortedBy { it.name }
    private fun read(f: File) = runCatching { json.decodeFromString<Item>(f.readText()) }.getOrNull()
    fun count(user: String? = null) = files().mapNotNull(::read).count { !it.refused && (it.user == null || it.user == user) }
    /** Everything that is here, whoever it belongs to and whether it can still be sent or not. */
    fun all() = files().size
    /** Whether something of somebody else is still here. */
    fun left(user: String?) = files().any { f -> read(f)?.user.let { it != null && it != user } }
    /** Whether something would still go if its sender signed in. */
    fun asleep(user: String?) = files().mapNotNull(::read).any { !it.refused && it.user != null && it.user != user }
    fun forget(user: String?) { for (f in files()) if (read(f)?.user.let { it != null && it != user }) delete(f) }
    /** Forgets what will not be sent any more. */
    fun dismiss(user: String?) { for (f in files()) { val i = read(f); if (i == null || i.refused || (i.user != null && i.user != user)) delete(f) } }
    private fun picture(f: File) = File(dir, f.nameWithoutExtension + ".jpg")
    private fun delete(f: File) { f.delete(); picture(f).delete() }

    /**
     * `photo`: JPEG or MP4, already small and without metadata. `user`: whoever uses this phone next must not send it in their own name.
     * Returns the key by which what belongs to it can follow.
     */
    @Synchronized fun add(path: String, body: JsonObject, photo: ByteArray? = null, user: String? = null): String {
        val at = now(); val key = onceKey(); val name = "$at-%04d-${key.take(6)}".format(java.util.Locale.ROOT, count++ % 10_000) // in the order they were added, within a millisecond too
        photo?.let { File(dir, "$name.jpg").replace(it) } // first, so an item never exists without its picture
        File(dir, "$name.json").replace(json.encodeToString(Item(path, JsonObject(body + ("once" to JsonPrimitive(key))), at, photo != null, user)).toByteArray())
        return key
    }

    @Serializable private data class Uploaded(val photo: String)
    /** A call must not wait for its picture on a weak signal, so it goes without. */
    private suspend fun upload(server: Server, picture: File): String? {
        suspend fun send() = picture.readBytes().let { decode<Uploaded>(server.send("POST", if (isVideo(it)) "/api/videos" else "/api/photos", it)).photo }
        return if (calls) withTimeoutOrNull(patience) { try { send() } catch (_: ApiError) { null } } else send()
    }

    /** Returns the messages of what the server refused for good. */
    suspend fun flush(server: Server, user: String? = null): List<String> =
        if (!calls) lane(server, user, lock) { true }
        // Whoever needs help does not wait behind somebody who was found, nor behind the picture of it.
        else coroutineScope { listOf(async { lane(server, user, help) { it } }, async { lane(server, user, lock) { !it } }).awaitAll().flatten() }

    private suspend fun lane(server: Server, user: String?, lock: Mutex, takes: (sos: Boolean) -> Boolean): List<String> {
        if (!lock.tryLock()) return emptyList()
        try {
            val refused = mutableListOf<String>()
            for (f in files()) {
                val item = read(f)
                if (!takes(item?.body?.get("type") == JsonPrimitive("sos"))) continue
                if (item != null && (item.refused || (item.user != null && item.user != user))) continue
                if (item != null) try {
                    val extra = mutableMapOf<String, JsonElement>()
                    if (item.photo) upload(server, picture(f))?.let { extra["photo"] = JsonPrimitive(it) }
                    extra["late"] = JsonPrimitive(maxOf(0, now() - item.at))
                    server.send("POST", item.path, JsonObject(item.body + extra).toString().toByteArray())
                } catch (e: ApiError) {
                    if (e.code == 401) signedOut = true
                    if (e.temporary) return refused
                    refused += e.message
                    // Nobody may believe that a call for help has arrived because the warning went away.
                    if (calls) { f.replace(json.encodeToString(item.copy(refused = true)).toByteArray()); continue }
                }
                delete(f)
            }
            return refused
        } finally { lock.unlock() }
    }
}
