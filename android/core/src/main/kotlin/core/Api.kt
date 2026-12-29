package core

import java.io.IOException
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

/** code null: no answer at all. The message is an English text, the key of the dictionary. */
class ApiError(val code: Int?, override val message: String, val params: Map<String, String> = emptyMap(),
    /** The server is busy and said when to come back, in milliseconds. */ val wait: Long? = null) : Exception(message) {
    /** Worth sending again later. Everything else in the 4xx range is final. */
    val temporary get() = code == null || code == 401 || code == 428 || code == 429 || code >= 500
}

interface Server { suspend fun send(method: String, path: String, body: ByteArray? = null): String }

suspend fun Server.post(path: String, method: String = "POST", body: JsonObjectBuilder.() -> Unit = {}) = send(method, path, buildJsonObject(body).toString().toByteArray())
inline fun <reified T> decode(text: String): T = try { json.decodeFromString<T>(text) } catch (e: IllegalArgumentException) { System.err.println("Unexpected answer: ${e.message}"); throw ApiError(500, "Server error") }

/** `userAgent` must contain the word Android: the list of signed-in devices is made from it. */
class HttpServer(val base: String, private val userAgent: String, cookies: CookieJar) : Server {
    val client = OkHttpClient.Builder().cookieJar(cookies).callTimeout(20, TimeUnit.SECONDS)
        .dispatcher(Dispatcher().apply { maxRequestsPerHost = maxRequests }) // everything goes to one host, and nothing urgent may wait for the rest
        .addInterceptor { it.proceed(it.request().newBuilder().header("User-Agent", userAgent).build()) }.build()
    private val photos = client.newBuilder().callTimeout(120, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS).build()
    private val videos = photos.newBuilder().callTimeout(15, TimeUnit.MINUTES).build()
    private val live = client.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS).build() // a ping comes every 15 seconds

    fun url(path: String) = base.trimEnd('/') + path

    /** Unlike a blocking call, this one ends when whoever asked stops waiting: a slow photo is given up in time. */
    private suspend fun OkHttpClient.answer(request: Request): Triple<Int, String, Long?> = suspendCancellableCoroutine { k ->
        val call = newCall(request)
        k.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = k.resumeWithException(e)
            override fun onResponse(call: Call, response: Response) = k.resumeWith(runCatching { response.use { Triple(it.code, it.body.string(), it.header("Retry-After")?.toDoubleOrNull()?.let { s -> (s * 1000).toLong() }) } })
        })
    }

    override suspend fun send(method: String, path: String, body: ByteArray?): String = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url(path)).method(method, if (method == "GET") null else (body ?: ByteArray(0)).toRequestBody()).build()
        val (code, text, wait) = try { (when (path) { "/api/photos" -> photos; "/api/videos" -> videos; else -> client }).answer(request) }
            catch (_: IOException) { throw ApiError(null, "Can’t reach the server") }
        if (code in 200..299) return@withContext text
        val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
        val message = o?.get("error")?.jsonPrimitive?.content ?: throw ApiError(code, "Error ({code})", mapOf("code" to "$code"), wait)
        throw ApiError(code, message, (o["params"] as? JsonObject)?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap(), wait)
    }

    /** A file of any size. It has no time limit as long as data keeps coming. */
    suspend fun download(path: String, to: OutputStream) = withContext(Dispatchers.IO) {
        val answer = try { live.newCall(Request.Builder().url(url(path)).build()).execute() } catch (_: IOException) { throw ApiError(null, "Can’t reach the server") }
        answer.use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, "Error ({code})", mapOf("code" to "${r.code}"))
            try { r.body.byteStream().copyTo(to) } catch (_: IOException) { throw ApiError(null, "Can’t reach the server") }
        }
        Unit
    }

    /** Server-sent events until the connection breaks. */
    fun events(caseId: String) = callbackFlow<Pair<String, String>> {
        val call = live.newCall(Request.Builder().url(url("/api/cases/$caseId/stream")).build())
        Thread {
            try {
                call.execute().use { r ->
                    if (r.code == 404) throw ApiError(404, "No such search")
                    if (!r.isSuccessful) throw IOException("${r.code}")
                    var name = ""
                    val source = r.body.source()
                    while (true) {
                        val line = source.readUtf8Line() ?: break
                        if (line.startsWith("event: ")) name = line.substring(7)
                        else if (line.startsWith("data: ")) trySendBlocking(name to line.substring(6))
                    }
                }
                close()
            } catch (e: Exception) { close(e) }
        }.start()
        awaitClose { call.cancel() }
    }.flowOn(Dispatchers.IO)
}

/** The server stores things with the same key only once, so sending again after a lost answer is safe. */
fun onceKey() = UUID.randomUUID().toString().replace("-", "")
