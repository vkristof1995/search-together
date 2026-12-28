package app

import android.content.Context
import core.Geo
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.floor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import okhttp3.Cache
import okhttp3.CacheControl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.maplibre.android.MapLibre
import org.maplibre.android.module.http.HttpRequestUtil

/** Pieces of the map that were looked at, and those around an opened search, stay on the phone. */
object Tiles {
    private const val MAP = "https://tiles.openfreemap.org/planet"
    @Serializable private data class Source(val tiles: List<String>)
    private var client: OkHttpClient? = null
    private var job: Job? = null
    private var started = false

    @Synchronized private fun client(context: Context) = client ?: OkHttpClient.Builder().cache(Cache(File(context.noBackupFilesDir, "map"), 200_000_000)).callTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            try { chain.proceed(chain.request()) } catch (e: IOException) {
                val old = chain.proceed(chain.request().newBuilder().cacheControl(CacheControl.FORCE_CACHE).build())
                if (old.isSuccessful) old else { old.close(); throw e }
            }
        }.build().also { client = it }

    /** The map asks even when the phone says that there is no network: the answer may be here. */
    fun start(context: Context) {
        if (!started) { HttpRequestUtil.setOkHttpClient(client(context)); started = true }
        MapLibre.setConnected(true)
    }
    /** What is missing on the map is asked for at once, not after a growing pause. */
    fun again() { if (started) { MapLibre.setConnected(false); MapLibre.setConnected(true) } }

    /** The map 5 km around, from the whole district to single paths. About 60 pieces, and only what is not here yet. */
    fun save(context: Context, lat: Double, lng: Double, km: Double = 5.0) {
        val http = client(context); job?.cancel()
        job = CoroutineScope(Dispatchers.IO).launch {
            fun get(url: String) = try { http.newCall(Request.Builder().url(url).build()).execute().use { if (it.isSuccessful) it.body.string() else null } } catch (_: IOException) { null }
            val url = get(MAP)?.let { runCatching { core.decode<Source>(it).tiles.first() }.getOrNull() } ?: return@launch
            val at = Geo.cell(lat, lng); val span = km * 1000 / (40_075_016 * cos(Math.toRadians(lat)))
            for (z in 9..14) {
                val n = 1 shl z
                fun tiles(v: Int) = floor((v / Geo.GRID - span) * n).toInt()..floor((v / Geo.GRID + span) * n).toInt()
                for (x in tiles(at.x)) for (y in tiles(at.y)) { if (job?.isCancelled == true) return@launch; get(url.replace("{z}", "$z").replace("{x}", "$x").replace("{y}", "$y")) }
            }
        }
    }
}
