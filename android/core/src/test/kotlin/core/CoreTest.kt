package core

import java.io.File
import java.nio.file.Files
import kotlin.math.abs
import kotlin.test.*
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*

class CoreTest {
    private fun folder() = Files.createTempDirectory("walks").toFile()
    private fun fix(i: Int) = Fix(47.5 + i * 1e-4, 19.0, 5.0, i * 6000L)

    private class Fake : Server {
        var fail: ApiError? = null; var loseAnswer = false
        val calls = mutableListOf<String>(); val times = mutableListOf<Long>(); val bodies = mutableListOf<JsonObject>()
        override suspend fun send(method: String, path: String, body: ByteArray?): String {
            fail?.let { throw it }
            calls += path
            if (path != "/api/photos") {
                val o = json.parseToJsonElement(String(body!!)).jsonObject
                bodies += o
                o["points"]?.jsonArray?.forEach { times += it.jsonObject["t"]!!.jsonPrimitive.long }
            }
            if (loseAnswer) { loseAnswer = false; throw offline }
            return """{"id":"s1","every":2000,"photo":"x.jpg"}"""
        }
        val offline = ApiError(null, "Can’t reach the server")
    }

    @Test fun agreesWithTheServer() {
        val v = json.parseToJsonElement(File("../../test/vectors/geo.json").readText()).jsonObject
        fun JsonElement.nums() = jsonArray.map { it.jsonPrimitive.double }
        fun JsonElement.d(k: String) = jsonObject[k]!!.jsonPrimitive.double
        fun JsonElement.fix() = Fix(d("lat"), d("lng"), d("acc"), d("t").toLong())
        fun JsonElement.cell() = jsonArray.let { Cell(it[0].jsonPrimitive.int, it[1].jsonPrimitive.int) }
        for (e in v["toCell"]!!.jsonArray.map { it.jsonObject }) {
            val c = e["cell"]!!.cell(); val (lat, lng) = Geo.center(c.x.toDouble(), c.y.toDouble()); val m = e["center"]!!.nums()
            assertEquals(c, Geo.cell(e["lat"]!!.jsonPrimitive.double, e["lng"]!!.jsonPrimitive.double))
            assertTrue(abs(lat - m[0]) < 1e-9 && abs(lng - m[1]) < 1e-9)
        }
        for (e in v["distance"]!!.jsonArray.map { it.jsonObject }) {
            val a = e["from"]!!.nums(); val b = e["to"]!!.nums()
            assertEquals(e["meters"]!!.jsonPrimitive.double, Geo.distance(a[0], a[1], b[0], b[1]), 1e-3)
        }
        val cases = v["searchedCells"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 14)
        for (e in cases) {
            val prev = e["prev"]?.takeIf { it !is JsonNull }?.fix()
            assertEquals(e["cells"]!!.jsonArray.map { it.cell() }, Geo.searchedCells(prev, e["next"]!!.fix(), Mode.valueOf(e["mode"]!!.jsonPrimitive.content)), e["name"].toString())
        }
        val walks = v["walked"]!!.jsonArray.map { it.jsonObject }
        assertTrue(walks.size >= 7)
        for (w in walks) {
            val mode = Mode.valueOf(w["mode"]!!.jsonPrimitive.content); var anchor: Fix? = null; var last: Fix? = null; var meters = 0.0
            for (p in w["points"]!!.jsonArray.map { it.fix() }) { val (a, m) = Geo.walked(anchor, p, Geo.searchedCells(last, p, mode).isNotEmpty()); anchor = a; last = p; meters += m }
            assertEquals(w["meters"]!!.jsonPrimitive.double, meters, 1e-3, w["name"].toString())
        }
    }

    @Test fun aRectangleIsPulledAndTurned() {
        fun gap(a: List<Double>, b: List<Double>) = Geo.distance(a[0], a[1], b[0], b[1])
        var o = Outline.start(Outline.Kind.BOX, 47.5, 19.0, 400.0)
        assertEquals(400.0, gap(o.polygon[0], o.polygon[1]), 0.5); assertEquals(280.0, gap(o.polygon[1], o.polygon[2]), 0.5)
        for (angle in listOf(0.0, 30.0, -100.0)) { // every corner stays under the finger, and the opposite one where it was
            val a = Math.toRadians(angle); o = o.moved("turn", 47.5 + Math.cos(a) * 0.003, 19 + Math.sin(a) * 0.003 / Math.cos(Math.toRadians(47.5)))
            assertEquals(angle, o.angle, 0.5)
            for (i in 0..3) {
                val c = o.polygon[i]; val to = listOf(c[0] + (c[0] - 47.5) * 0.5, c[1] + (c[1] - 19) * 0.5); val q = o.moved("$i", to[0], to[1])
                assertTrue(gap(q.polygon[i], to) < 0.5 && gap(q.polygon[(i + 2) % 4], o.polygon[(i + 2) % 4]) < 0.5)
                assertEquals(500.0, q.width, 1.0); assertEquals(350.0, q.height, 1.0)
            }
        }
        assertEquals(0.0, o.moved("turn", 47.503, 19.0001).angle)
    }
    @Test fun aCircleHasARadiusAndCornersAreSetOneByOne() {
        val c = Outline.start(Outline.Kind.CIRCLE, 47.5, 19.0, 600.0)
        assertTrue(c.ready && c.polygon.size == 48 && c.polygon.all { abs(Geo.distance(47.5, 19.0, it[0], it[1]) - 300) < 0.5 })
        val far = c.moved("middle", 47.6, 19.1).moved("edge", 47.61, 19.1)
        assertEquals(Geo.distance(47.6, 19.1, 47.61, 19.1), far.radius, 0.5)
        assertTrue(far.moved("edge", 47.62, 19.1).tooLarge)
        assertEquals(300.0, Outline.start(Outline.Kind.BOX, 47.5, 19.0, 600.0).becoming(Outline.Kind.CIRCLE)?.radius); assertEquals(null, c.becoming(Outline.Kind.FREE))
        var f = Outline.start(Outline.Kind.FREE, 47.5, 19.0, 400.0)
        assertTrue(!f.ready && f.handles.isEmpty())
        f = f.plus(47.5, 19.0).plus(47.51, 19.0).plus(47.51, 19.01)
        assertTrue(f.ready); assertEquals(0.417, f.km2, 0.01); assertEquals(0.835, f.moved("2", 47.51, 19.02).km2, 0.01)
        assertTrue(!f.undone().ready)
    }

    @Test fun aWalkWithoutSignalSurvivesARestart() = runBlocking {
        val dir = folder(); val server = Fake().apply { fail = offline }
        val a = WalkStore(dir)
        a.start("c", Mode.foot, 1)
        for (i in 0 until 900) a.add(fix(i))
        assertEquals(WalkStore.Outcome.Later, a.upload(server, 50))

        val b = WalkStore(dir) // the app was killed
        assertNotNull(b.current)
        assertEquals(900, b.waiting())
        b.add(fix(900))
        b.finish()
        server.fail = null
        assertEquals(WalkStore.Outcome.Idle, b.upload(server, null))
        assertEquals((0..900).map { it * 6000L }, server.times)
        assertEquals(listOf("/api/cases/c/sessions") + List(3) { "/api/sessions/s1/points" } + "/api/sessions/s1/stop", server.calls)
        assertEquals(0, dir.list()!!.size)
    }

    @Test fun aHalfWrittenLineLosesOnlyItself() {
        val dir = folder(); val a = WalkStore(dir); val w = a.start("c", Mode.foot, 1)
        a.add(fix(0))
        File(dir, "${w.once}.points").appendText("""{"lat":47.""")
        val b = WalkStore(dir)
        b.add(fix(1))
        assertEquals(listOf(fix(0), fix(1)), b.points(w))
    }

    @Test fun aLostAnswerIsSentAgainAndARejectionIsFinal() = runBlocking {
        val server = Fake(); val store = WalkStore(folder())
        store.start("c", Mode.foot, 1)
        store.upload(server, null)
        store.add(fix(0))
        server.loseAnswer = true
        assertEquals(WalkStore.Outcome.Later, store.upload(server, null))
        assertEquals(1, store.waiting())
        server.fail = ApiError(503, "no")
        assertEquals(WalkStore.Outcome.Later, store.upload(server, null))
        server.fail = ApiError(410, "no")
        assertEquals(WalkStore.Outcome.Rejected("no"), store.upload(server, null))
        assertNull(store.current)
    }

    @Test fun aBusyServerIsLeftInPeace() = runBlocking {
        val busy = ApiError(503, "no")
        assertEquals(listOf(5000L, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000, 120_000), (1..8).map { pauseAfter(busy, it, 1.0) })
        assertEquals(30_000, pauseAfter(ApiError(503, "no", wait = 30_000), 1, 1.0))
        assertEquals(120_000, pauseAfter(ApiError(503, "no", wait = 9_000_000), 1, 1.0))
        assertEquals(20_000, pauseAfter(ApiError(null, "Can’t reach the server"), 9, 1.0)) // the signal may be back at once
        assertEquals(0, pauseAfter(ApiError(401, "no"), 3))

        val server = Fake(); val store = WalkStore(folder())
        store.start("c", Mode.foot, 1)
        for (i in 0 until 50) store.add(fix(i))
        server.fail = busy
        assertEquals(WalkStore.Outcome.Later, store.upload(server, null))
        assertTrue(store.pause > 4000)
        server.fail = null
        assertEquals(WalkStore.Outcome.Idle, store.upload(server, null))
        assertEquals(0, store.pause)
        assertEquals(50, server.times.size); assertEquals(2, server.calls.size) // all of them together
    }

    @Test fun outboxKeepsWhatCouldNotBeSent() = runBlocking {
        val dir = folder(); val server = Fake(); val box = Outbox(dir)
        box.add("/x", buildJsonObject { put("text", "a") }, byteArrayOf(1))
        server.fail = ApiError(503, "no")
        assertEquals(emptyList(), box.flush(server))
        assertEquals(1, box.count())
        server.fail = null
        assertEquals(emptyList(), Outbox(dir).flush(server))
        assertEquals("x.jpg", server.bodies[0]["photo"]!!.jsonPrimitive.content)
        assertEquals(32, server.bodies[0]["once"]!!.jsonPrimitive.content.length)
        box.add("/x", buildJsonObject { put("text", "b") })
        server.fail = ApiError(403, "no")
        assertEquals(listOf("no"), box.flush(server))
        assertEquals(0, dir.list()!!.size)
    }

    @Test fun aCallForHelpComesFirstAndIsNeverForgotten() = runBlocking {
        val dir = folder(); val server = Fake(); val box = Outbox(dir, calls = true)
        box.add("/found", buildJsonObject { put("type", "found") }, byteArrayOf(1), "anna"); Thread.sleep(2)
        box.add("/sos", buildJsonObject { put("type", "sos") }, user = "anna")
        val noPictures = object : Server { override suspend fun send(method: String, path: String, body: ByteArray?) = if (path == "/api/photos") throw ApiError(428, "Accept the terms first") else server.send(method, path, body) }
        assertEquals(emptyList(), box.flush(noPictures, "anna"))
        assertEquals(listOf("/sos", "/found"), server.calls) // the find does not wait for its picture
        assertEquals(0, box.all())

        box.add("/sos", buildJsonObject { put("type", "sos") }, user = "anna")
        server.fail = ApiError(409, "This search is closed")
        assertEquals(listOf("This search is closed"), box.flush(server, "anna"))
        assertEquals(emptyList(), box.flush(server, "anna"))
        assertEquals(0, box.count("anna")); assertEquals(1, box.all()) // so that the warning stays
        box.dismiss("anna")
        assertEquals(0, dir.list()!!.size)
    }

    /** With a real connection: a picture that crawls holds up neither the find it belongs to, nor a call for help. */
    @Test fun aSlowPictureHoldsUpNobody() = runBlocking {
        val seen = java.util.concurrent.ConcurrentHashMap<String, Long>(); val begin = System.currentTimeMillis()
        val web = com.sun.net.httpserver.HttpServer.create(java.net.InetSocketAddress("127.0.0.1", 0), 0).apply {
            executor = java.util.concurrent.Executors.newCachedThreadPool { Thread(it).apply { isDaemon = true } }
            createContext("/") { x ->
                if (x.requestURI.path == "/api/photos") Thread.sleep(60_000)
                x.requestBody.readBytes(); seen[x.requestURI.path] = System.currentTimeMillis() - begin
                x.sendResponseHeaders(200, 2); x.responseBody.use { it.write("{}".toByteArray()) }
            }
            start()
        }
        try {
            val server = HttpServer("http://127.0.0.1:${web.address.port}", "Android", okhttp3.CookieJar.NO_COOKIES); val box = Outbox(folder(), calls = true, patience = 1500)
            box.add("/found", buildJsonObject { put("type", "found") }, byteArrayOf(1))
            coroutineScope {
                launch { box.flush(server) }
                delay(300)
                box.add("/sos", buildJsonObject { put("type", "sos") })
                box.flush(server)
                assertTrue(seen["/sos"]!! < 1300, "the call went at ${seen["/sos"]} ms")
            }
            assertTrue(seen["/found"]!! in 1400..5000, "the find went at ${seen["/found"]} ms")
            assertEquals(0, box.all())
        } finally { web.stop(0) }
    }

    @Test fun nothingIsSentInTheNameOfTheNextPerson() = runBlocking {
        val dir = folder(); val server = Fake(); val box = Outbox(dir)
        box.add("/anna", buildJsonObject { put("text", "a") }, user = "anna")
        box.add("/bob", buildJsonObject { put("text", "b") }, user = "bob")
        assertEquals(emptyList(), box.flush(server, "bob"))
        assertEquals(listOf("/bob"), server.calls)
        assertEquals(0, box.count("bob")); assertEquals(1, box.count("anna"))
        server.fail = ApiError(401, "Join first") // signed out from another device: kept until they are back
        assertEquals(emptyList(), box.flush(server, "anna"))
        assertTrue(box.signedOut); assertTrue(box.asleep(null)); assertFalse(box.asleep("anna"))
        server.fail = null
        assertEquals(emptyList(), box.flush(server, "anna"))
        assertEquals(listOf("/bob", "/anna"), server.calls)

        val walks = WalkStore(folder())
        walks.start("c", Mode.foot, 1, "anna"); walks.add(fix(1)); walks.finish()
        assertEquals(WalkStore.Outcome.Idle, walks.upload(server, null, "bob"))
        assertEquals(1, walks.waiting("anna")); assertEquals(0, walks.waiting("bob"))
        walks.upload(server, null, "anna")
        assertEquals(0, walks.waiting("anna"))
    }

    @Test fun aSearchOpensWithoutSignalAsItWasLast() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47,"seen_lng":19,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        val dir = folder(); val a = Shelf(dir)
        assertEquals(null, a.search("c"))
        a.keep("c", whole, "[[10,20,2,123]]", "[]", Geo.GRID)
        assertTrue(a.note("c", "message", """{"id":"m","text":"at the mill","t":5}""")); assertTrue(a.note("c", "cells", """{"c":[5,6,1]}""")); assertTrue(a.note("c", "moved", "rubbish")) // the last one is not kept
        File(dir, "c+news").appendText("99 message {\"id\":") // the app ended in the middle of a line
        val (l, at) = Shelf(dir).search("c")!! // the app was started again
        assertEquals(listOf("at the mill"), l.messages.map { it.text }); assertEquals(mapOf(Cell(10, 20) to 2, Cell(5, 6) to 1), l.cells)
        assertTrue(System.currentTimeMillis() - at in 0..5000)
        a.keep("c", whole, "[[10,20,2,123]]", "[]", 3e6)
        val other = a.search("c")!!.first
        assertTrue(other.messages.isEmpty() && other.cells.isEmpty()) // old news are gone, and ground of another grid is not drawn
        a.put("photos/x.jpg", byteArrayOf(1)); a.forget("c")
        assertEquals(null, a.search("c")); assertEquals(1, a.get("photos/x.jpg")!!.size)
        a.prune(bytes = 0)
        assertEquals(null, a.get("photos/x.jpg"))
    }

    @Test fun appliesMovementAndSquares() {
        val whole = """{"case":{"id":"c","name":"A","age":null,"seen_at":1,"seen_lat":47,"seen_lng":19,"status":"active"},"can":{"review":true,"details":true,"place":true,"health":false,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[{"id":"p","type":"found","status":"open","t":1,"hidden":true}],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":1,"meters":3493,"cells":7}}"""
        val people = """[{"n":1,"id":"a","meters":5,"t":1,"lat":47,"lng":19,"live":true,"name":null},{"n":2,"id":"b","meters":5,"t":1,"lat":47,"lng":19,"live":true}]"""
        val other = Live.load(whole, "[[10,20,2,123]]", people, 3e6).apply("cells", """{"c":[1,2,1]}""")
        assertTrue(other.cells.isEmpty()) // it would be drawn in the wrong place
        assertEquals(1, other.cover(listOf(Cell(5, 6))).cells.size) // what this phone walked is right
        val old = Live.load(whole, "[[10,20,2,123]]", people, null).apply("cells", """{"c":[1,2,1]}""") // a server from before the finer grid
        assertEquals(listOf(Cell(20, 40), Cell(20, 41), Cell(21, 40), Cell(21, 41)).associateWith { 2 } + listOf(Cell(2, 4), Cell(2, 5), Cell(3, 4), Cell(3, 5)).associateWith { 1 }, old.cells)
        assertEquals(123.0, old.walked[Cell(21, 41)])
        var l = Live.load(whole, "[[10,20,2,123]]", people)
        l = l.apply("moved", """{"t":9,"set":[],"gone":[2],"origin":[4750000,1905000],"at":[1,10,-20,42]}""")
        assertEquals(1, l.searchers.size)
        assertEquals(47.5001, l.searchers[0].lat, 1e-9); assertEquals(19.0498, l.searchers[0].lng, 1e-9)
        l = l.apply("moved", """{"t":9,"set":[],"gone":[],"origin":null,"at":[]}""").apply("cells", """{"t":9,"c":[100,200,1,1,-1,3]}""").apply("new", "{}")
        assertEquals(mapOf(Cell(10, 20) to 2, Cell(100, 200) to 1, Cell(101, 199) to 3), l.cells)
        l = l.cover(listOf(Cell(10, 20), Cell(5, 5)))
        assertEquals(2, l.cells[Cell(10, 20)]); assertEquals(1, l.cells[Cell(5, 5)])
    }

    @Test fun readsTheTeamAndHowMuchOfAnAreaIsCovered() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        val l = Live.load(whole, "[[10,20,2,5000]]", "[]")
        assertTrue(!l.staff && l.team.isEmpty() && l.walked[Cell(10, 20)] == 5000.0)
        val m = l.apply("team", """[{"user_id":"u","role":"moderator","name":"B","avatar":null,"phone":null,"account":1}]""")
            .apply("offers", """[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","avatar":null,"lat":47,"lng":19,"t":1,"mine":false}]""")
        assertEquals("moderator" to "dog", m.team[0].role to m.offers[0].text)
        assertTrue(m.offers[0].job == null && m.duty == null)
        val d = m.apply("offers", """[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","lat":47,"lng":19,"t":1,"mine":true,"ready":true,"at_t":null,"order":{"id":"x","text":"mill","lat":47.1,"lng":19.1,"area_id":null,"status":"sent","t":2,"changed_t":2}}]""")
            .apply("offer-at", """{"id":"o","lat":47.2,"lng":19.2,"t":7}""").apply("offer-at", """{"id":"gone","lat":1,"lng":1,"t":7}""")
        assertTrue(d.offers[0].job == Help.Job.ASKED && d.offers[0].lat == 47.2 && d.offers[0].at_t == 7.0 && d.duty?.order?.text == "mill")
        assertTrue(m.cover(listOf(Cell(1, 1))).walked[Cell(1, 1)]!! > 1e12)
        val square = listOf(listOf(47.501, 19.0), listOf(47.501, 19.002), listOf(47.5, 19.002), listOf(47.5, 19.0)); val middle = Geo.cell(47.5005, 19.001)
        assertEquals(1.0 to 0.0, Geo.coverage(square) { true } to Geo.coverage(square) { false })
        assertEquals(0.5, Geo.coverage(square) { it.x < middle.x }, 0.1)
    }

    @Test fun knowsWhatTheTeamNeedsAndWhoIsAsked() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        val l = Live.load(whole, "[]", "[]")
        assertTrue(l.needs.isEmpty() && l.job == null)
        fun mine(id: String, status: String, others: Int) = """{"id":"$id","kind":"Dog","text":"mill","count":2,"lat":47.1,"lng":19.1,"area_id":null,"status":"${if (others > 0) "taken" else "open"}","t":1,"changed_t":1,"mine":{"id":"x$id","status":"$status","t":1,"until":null,"checking":false,"others":$others}}"""
        val a = l.apply("needs", "[${mine("b", "sent", 2)},${mine("a", "sent", 0)}]")
        assertTrue(a.job?.id == "b" && a.job!!.full && a.duty == null)
        val b = l.apply("needs", "[${mine("b", "sent", 0)},${mine("a", "accepted", 0)}]")
        assertTrue(b.job?.id == "a" && !b.job!!.full)
        val m = l.apply("offers", """[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","lat":47.5,"lng":19.5,"base_lat":47,"base_lng":19,"km":25,"t":1,"mine":false,"ready":true,"at_t":null,"order":null}]""")
            .apply("needs", """[{"id":"n","kind":"","text":"mill","count":1,"lat":47.1,"lng":19.1,"area_id":null,"status":"taken","t":1,"changed_t":1,"mine":null,"people":[{"id":"p","status":"accepted","t":1,"changed_t":2,"until":9,"checking":false,"name":"D","avatar":null,"phone":null,"offer":null,"lat":null,"lng":null,"at_t":null},{"id":"q","status":"sent","t":1,"changed_t":2,"until":9,"checking":false,"name":"C","avatar":null,"phone":"1","offer":"o","lat":null,"lng":null,"at_t":null}]}]""")
        assertTrue(m.job == null && m.place(m.needs[0].people[0]) == null && m.place(m.needs[0].people[1]) == 47.5 to 19.5 && m.offers[0].km == 25)
        assertEquals(47.3 to 19.3, m.apply("order-at", """{"id":"p","lat":47.3,"lng":19.3,"t":7}""").let { it.place(it.needs[0].people("accepted")[0]) })
        assertEquals(47.5 to -19.04, roughly(47.49812) to roughly(-19.0449))
    }

    @Test fun everythingCanBeFoundAndFiltered() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        var l = Live.load(whole, "[]", "[]")
        fun one(id: String, type: String, status: String, text: String) = """{"id":"$id","type":"$type","status":"$status","t":1,"lat":47,"lng":19,"text":"$text"}"""
        l = l.apply("pins", "[${one("a", "sighting", "open", "Kék dzseki")},${one("b", "camera", "verified", "")},${one("s", "sos", "open", "")}]")
        l = l.apply("needs", """[{"id":"n","kind":"Drone","text":"","status":"open","count":1,"lat":47,"lng":19,"changed_t":1,"mine":null}]""")
        val say = { x: String -> mapOf("Drone" to "Drón", "Camera" to "Kamera")[x] ?: x }
        assertTrue(l.find("dzseki", say = say).map { it.key } == listOf("pins a") && l.find("dron", say = say).map { it.key } == listOf("needs n") && l.find("kamera", say = say).map { it.title } == listOf("Kamera"))
        assertTrue(l.find("", "pins", "pins:open", say).map { it.id } == listOf("a", "s") && l.find("", "needs", say = say).size == 1)
        fun left(q: Quick, now: Double, lat: Double) = l.quick(q, lat to 19.001, now).map { it.id }.toSet()
        assertTrue(left(Quick.WAITING, 1e10, 47.0) == setOf("a", "s", "n") && left(Quick.FRESH, 1000.0, 47.0) == setOf("a", "b", "s", "n") && left(Quick.FRESH, 1e10, 47.0).isEmpty())
        assertTrue(left(Quick.NEAR, 1.0, 47.0) == setOf("a", "b", "s", "n") && left(Quick.NEAR, 1.0, 48.0).isEmpty() && l.quick(Quick.NEAR, null, 1.0).isEmpty() && left(Quick.DANGER, 1.0, 47.0).isEmpty())
        val (a, b, sos) = l.pins.map { it.found }
        assertTrue(Layers().shows(a) && !Layers().less)
        val less = Layers(own = mapOf("pins.sighting" to false))
        assertTrue(!less.shows(a) && less.shows(b) && less.less)
        val off = mapOf("pins" to "off"); val no = mapOf("pins" to false)
        assertTrue(!Layers(own = mapOf("pins:verified" to false)).shows(b) && !Layers(off).shows(b) && Layers(off, mapOf("pins" to true)).shows(b))
        assertTrue(Layers(mapOf("pins" to "must"), no + ("pins.camera" to false)).shows(b))
        assertTrue(Layers(own = no, only = setOf("pins a")).shows(a) && !Layers(only = setOf("pins a")).shows(b))
        assertTrue(Layers(own = no, only = emptySet()).shows(sos)) // nothing hides a call for help
    }

    @Test fun similarReportsAreOneAndWhoeverIsMutedKnows() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[{"id":"a","type":"clue","status":"open","t":1,"same":1,"user_id":"u"},{"id":"b","type":"clue","status":"open","t":2,"same":0,"same_as":"a"}],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        var l = Live.load(whole, "[]", "[]")
        assertTrue(l.rules == null && l.mutes.isEmpty()) // an older server sends neither
        assertTrue(l.pins.map { it.id } == listOf("a") && l.merged["a"]?.map { it.id } == listOf("b") && l.report("b")?.id == "a" && l.report("x") == null)
        l = l.apply("mutes", """[{"user_id":"u","name":"A","chat":1000,"pins":0}]""")
        assertTrue(l.muted("u", { it.chat }, 999.0) == 1000.0 && l.muted("u", { it.chat }, 1000.0) == null && l.muted("u", { it.pins }, 1.0) == null && l.muted("v", { it.chat }, 1.0) == null)
        l = l.apply("rules", """{"team":true,"slow":30,"reports":3,"pinned":{"id":"m","author":"A","text":"Hi","photo":null,"lat":null,"lng":null,"t":1}}""")
        assertTrue(l.rules!!.team && l.rules!!.pinned?.text == "Hi")
    }

    @Test fun aSignOfTheLegendSwitchesJustWhatItShows() {
        fun after(own: Map<String, Boolean>, key: String) = Layers(own = own + Layers(own = own).tapped(key))
        assertTrue(!after(emptyMap(), "zones").lit("zones") && after(mapOf("zones" to false), "zones").lit("zones"))
        val less = after(emptyMap(), "pins.clue")
        assertTrue(!less.lit("pins.clue") && less.lit("pins.camera") && less.lit("pins"))
        val one = after(mapOf("pins" to false), "pins.clue") // the layer was off: only this kind comes back
        assertTrue(one.lit("pins.clue") && !one.lit("pins.camera") && one["pins:open"])
    }

    @Test fun anAreaNarrowsTheMapAndTheLists() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[{"id":"a","type":"clue","status":"open","t":1,"same":1,"user_id":"u"},{"id":"b","type":"clue","status":"open","t":2,"same":0,"same_as":"a"}],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        val l = Live.load(whole, "[]", "[]").apply("pins", """[{"id":"in","type":"clue","status":"open","t":1,"lat":47.5,"lng":19.05},{"id":"out","type":"clue","status":"open","t":2,"lat":47.6,"lng":19.05},{"id":"nowhere","type":"clue","status":"open","t":3},{"id":"sos","type":"sos","status":"open","t":4,"lat":47.6,"lng":19.05}]""")
            .apply("zones", """[{"id":"round","kind":"danger","name":"Z","polygon":[[47,19],[47,20],[48,20],[48,19]]},{"id":"far","kind":"danger","name":"F","polygon":[[46,19],[46,20],[46.5,20]]}]""")
        val on = Layers(area = listOf(listOf(47.49, 19.04), listOf(47.49, 19.06), listOf(47.51, 19.06), listOf(47.51, 19.04)))
        assertTrue(on.less && l.seen(on).pins.map { it.id } == listOf("in", "sos")) // nothing hides a call for help
        val off = Layers(own = mapOf("pins" to false), area = on.area, opened = "pins out")
        assertTrue(off.shows(l.pins[1].found) && !off.shows(l.pins[0].found) && l.seen(off).pins.size == 1) // what was opened is there
        assertTrue(l.seen(on).zones.map { it.id } == listOf("round")) // it lies around the whole area
        assertTrue(l.seen(Layers(own = mapOf("pins" to false))).pins.map { it.id } == listOf("sos") && l.seen(Layers()).pins.size == 4)
        assertTrue(l.seen(Layers(only = setOf("pins in"))).pins.size == 4 && l.seen(Layers(only = setOf("pins in", "pins out"))).pins.size == 3)
    }

    @Test fun zonesWarnWhoeverWalksIn() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"""
        val l = Live.load(whole, "[]", "[]")
        assertTrue(l.zones.isEmpty() && l.info.layers == null) // an older server sends neither
        val ring = "[[47.501,19.0],[47.501,19.002],[47.5,19.002],[47.5,19.0]]"
        val z = l.apply("zones", """[{"id":"a","kind":"danger","name":"Quarry","note":"","polygon":$ring,"t":1},{"id":"b","kind":"base","name":"Car park","note":null,"polygon":$ring,"t":1},{"id":"c","kind":"new","name":"?","polygon":[],"t":1}]""").zones
        assertEquals(listOf(true, false, false), z.map { it.warns })
        assertTrue(z[0].has(47.5005, 19.001) && !z[0].has(47.502, 19.001) && !z[2].has(47.5005, 19.001))
    }
    @Test fun anOutlineHasItsOwnLimitForEveryUse() {
        val o = Outline.start(Outline.Kind.CIRCLE, 47.5, 19.0, 2000.0); val far = o.moved("edge", 47.53, 19.0)
        assertTrue(o.fits(Outline.LARGEST) && !far.fits(Outline.LARGEST) && far.fits(Outline.WIDEST))
        assertTrue(Outline.around(47.5, 19.0, 100.0).all { kotlin.math.abs(Geo.distance(47.5, 19.0, it[0], it[1]) - 100) < 1 })
    }
    @Test fun countsWhatIsUnreadInEveryConversation() {
        val whole = """{"case":{"id":"c","name":"A","seen_at":1,"seen_lat":47.5,"seen_lng":19.05,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true,"direct":true},"role":"admin","mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0},"direct":[{"id":"a","with":"w","name":"C","avatar":null,"mine":false,"team":false,"author":"X","text":"a","t":5}],"read":{"w":5}}"""
        val l = Live.load(whole, "[]", "[]")
        // The team counts what the helper wrote after I last looked.
        assertTrue(l.can.direct && l.talks.single().unread == 0)
        val m = l.apply("direct", """{"id":"b","with":"w","name":"C","avatar":null,"mine":true,"team":true,"author":"X","text":"b","t":6}""").apply("direct", """{"id":"c","with":"w","name":"C","avatar":null,"mine":false,"team":false,"author":"X","text":"c","t":7}""")
        assertTrue(m.talks.single().text == "c" && m.talks.single().unread == 1)
        assertEquals(0, m.apply("read", """{"with":"w","t":7}""").apply("read", """{"with":"w","t":5}""").talks.single().unread)
        assertEquals(6.0, m.apply("undirect", """{"id":"c"}""").talks.single().t, 0.0)
        val n = decode<Notices>("""{"notices":[{"id":"n","case":"c","case_name":"A","topic":"mine","title":"A","text":"mill","t":3,"read":false,"urgent":true,"order":"o","status":"sent"}],"unread":{"notices":1,"messages":2}}""")
        assertTrue(n.unread.all == 3 && n.notices[0].status == "sent" && n.notices[0].pin == null && n.talks.isEmpty())
    }

    @Test fun savingBatteryKeepsTheStripWhole() {
        for (mode in Mode.entries - Mode.car) {
            val r = Recorder(mode); val step = mode.maxSpeed * 0.95 * mode.pause / 111_195 // degrees north
            for (i in 0 until 20) { val p = Fix(47.5 + i * step, 19.0, 10.0, i * mode.pause * 1000L); val cells = r.look(p)!!; assertEquals(i == 0, cells.isEmpty()); r.keep(p, cells) }
            assertEquals(1, r.path.size)
        }
    }

    @Test fun aFastStretchIsOnTheRouteButNotSearched() {
        val r = Recorder(Mode.bike)
        fun take(lat: Double, t: Double) = Fix(lat, 19.0, 5.0, t.toLong()).let { p -> r.look(p)?.let { r.keep(p, it) } }
        for (i in 0..4) take(47.5 + i * 0.0002, i * 1000.0) // 80 km/h
        assertTrue(r.fast && r.meters == 0.0 && r.mode.limit < 40 && r.speed == 81 && r.path.map { it.size } == listOf(5))
        take(47.5009, 6000.0)
        assertTrue(!r.fast && r.meters > 0)
        take(47.6, 600_000.0) // nobody knows the way over a gap
        assertEquals(listOf(6, 1), r.path.map { it.size })
    }

    @Test fun peopleAreFoundWithoutAccents() {
        assertTrue(says("", "Kovács Éva") && says("eva kov", "Kovács Éva", "Drón") && says("DRON", "Kovács Éva", "Drón") && !says("dron kutya", "Kovács Éva", "Drón"))
    }

    @Test fun aDriveIsOnlyOnTheRoute() {
        val r = Recorder(Mode.car)
        for (i in 0..4) Fix(47.5 + i * 0.0003, 19.0, 5.0, i * 5000L).let { p -> r.keep(p, r.look(p)!!) }
        assertTrue(r.meters == 0.0 && r.path.map { it.size } == listOf(5))
    }

    @Test fun readsRecordedTracksAndBackups() {
        val file = """<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="47.5" lon="19.1"><time>2026-12-01T10:00:00Z</time></trkpt><trkpt lat="47.6" lon="19.2"><time>2026-12-01T10:00:01Z</time></trkpt><trkpt lat="47.7" lon="19.3"><time>2026-12-01T10:00:05.500Z</time></trkpt><trkpt lat="1" lon="1"/></trkseg></trk></gpx>"""
        val p = gpx(file.byteInputStream())
        assertEquals(listOf(47.5, 47.7), p.map { it.lat })
        assertEquals(5500, p[1].t - p[0].t)
        assertEquals(1, gpx(file.take(180).byteInputStream()).size)
        assertEquals(100026L to "aB_9-x", receipt(("P".repeat(100004) + "search-together:aB_9-x").byteInputStream()))
        assertEquals(null, receipt("PK".byteInputStream()).second)
    }

    @Test fun aboutNotices() {
        fun target(more: String, topic: String = "team") = decode<Notice>("""{"id":"n","topic":"$topic","title":"","text":"","t":1$more}""").target
        assertEquals(About("need", "a"), target(""","about":{"kind":"need","id":"a"},"pin":"p""""))
        assertEquals(About("pin", "p"), target(""","pin":"p""""))
        assertEquals(About("order", "o"), target(""","order":"o""""))
        assertEquals(About("join"), target(""))
        assertEquals(About("notice"), target("", "new one"))
        assertEquals(About("need", "a.b"), About.of("need.a.b"))
        assertEquals(About("notice"), About.of("notice"))
        assertEquals(null, About.of(""))
    }
}
