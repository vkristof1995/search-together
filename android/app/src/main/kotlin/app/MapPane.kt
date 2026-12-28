package app

import android.content.Context
import android.content.res.Configuration
import android.graphics.*
import androidx.core.graphics.drawable.toBitmap
import android.os.SystemClock
import android.view.GestureDetector
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import core.Cell
import core.Fix
import core.Geo
import core.Help
import core.Layers
import core.Live
import core.Outline
import core.found
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.geometry.LatLngQuad
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.expressions.Expression.*
import org.maplibre.android.style.layers.*
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonOptions
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.style.sources.ImageSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point
import org.maplibre.geojson.Polygon

/** A place or an outline to show. Every new one moves the map, even to the same place. */
class Focus(val at: List<LatLng>)
/** Tells where the crosshair is when somebody asks. */
class Aim { var at: () -> LatLng? = { null }; /** The shorter side of what can be seen, in meters. */ var across: () -> Double? = { null } }
private class Held(val id: String, val at: LatLng)

/** `draft`: the outline being marked. Taps then go to `onTap`, and `onGrab` says where one of its handles was pulled.
 *  `onCenter`: the map picks a place, so it reports its center and leaves the photo out. `bottom`: pixels covered by the sheet. */
@Composable fun MapPane(
    live: Live?, me: Fix?, modifier: Modifier = Modifier, photo: Bitmap? = null, satellite: Boolean = false, follow: Int = 0, showJobs: Boolean = false, bottom: Int = 0,
    layers: Layers = Layers(), focus: Focus? = null, draft: () -> Outline? = { null }, marking: Boolean = false, onGrab: (String, LatLng) -> Unit = { _, _ -> }, sight: Aim? = null, start: LatLng? = null, onTap: (LatLng) -> Unit = {}, onPin: (String) -> Unit = {},
    onCenter: ((LatLng) -> Unit)? = null,
    /** A crosshair in the middle, to choose a place on the big map. */ aim: Aim? = null, onHelp: (String) -> Unit = {},
    /** For the team: something needed, or somebody on the way there without an offer. */ onNeed: ((String) -> Unit)? = null,
    /** During a walk the map goes along, except for a while after somebody has looked elsewhere. */ tracks: Boolean = false,
    /** Where I went on this walk. */ path: List<List<Fix>> = emptyList(),
    /** An area was tapped. */ onArea: ((String) -> Unit)? = null, onZone: ((String) -> Unit)? = null,
    /** A place was held, or clicked with the other button of a mouse; `held` marks it while its menu is open. */ onHold: ((LatLng) -> Unit)? = null, held: LatLng? = null,
    /** Somebody available was held and dragged there. */ onDrop: ((String, LatLng) -> Unit)? = null,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val picks = onCenter != null
    val report by rememberUpdatedState(onCenter); val tap by rememberUpdatedState(onTap); val pin by rememberUpdatedState(onPin); val drawing by rememberUpdatedState(marking); val marked by rememberUpdatedState(draft); val grab by rememberUpdatedState(onGrab)
    val helped by rememberUpdatedState(onHelp); val needed by rememberUpdatedState(onNeed); val chosen by rememberUpdatedState(onArea); val zoned by rememberUpdatedState(onZone); val drop by rememberUpdatedState(onDrop); val hold by rememberUpdatedState(onHold); val here = held
    val online = LocalModel.current.online
    LaunchedEffect(online) { if (online) Tiles.again() }
    var held by remember { mutableStateOf<Held?>(null) } // stays in the hand during live updates
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var style by remember { mutableStateOf<Style?>(null) }
    var rest by remember { mutableLongStateOf(0) } // until then the map stays where it is
    fun look(ms: Long) { val until = SystemClock.elapsedRealtime() + ms; if (abs(until - rest) > 500) rest = until }
    var part by remember { mutableStateOf<Part?>(null) }
    var moves by remember { mutableIntStateOf(0) }
    val view = remember {
        MapLibre.getInstance(context); Tiles.start(context)
        val at = start ?: if (live != null) LatLng(live.info.seen_lat, live.info.seen_lng) else LatLng(me?.lat ?: 0.0, me?.lng ?: 0.0)
        val options = MapLibreMapOptions.createFromAttributes(context).textureMode(true) // a surface of its own stays stretched when the phone is folded, and shines through a second map
            .camera(CameraPosition.Builder().target(at).zoom(if (live?.info?.vague == true) 11.0 else if (live == null) 12.0 else 14.0).build())
            .logoEnabled(false).compassEnabled(false).rotateGesturesEnabled(false).tiltGesturesEnabled(false).maxZoomPreference(19.0)
        MapView(context, options).apply {
            onCreate(null)
            getMapAsync { m ->
                map = m
                m.addOnCameraIdleListener { part = partOf(m, density.density) }
                m.addOnCameraMoveListener { moves++; m.cameraPosition.target?.let { report?.invoke(it) } }
                m.addOnMapClickListener { at ->
                    val p = m.projection.toScreenLocation(at); val r = 16 * density.density
                    if (!drawing && m.queryRenderedFeatures(RectF(p.x - r, p.y - r, p.x + r, p.y + r), *crowds.map { "$it-crowd" }.toTypedArray()).isNotEmpty()) {
                        m.animateCamera(CameraUpdateFactory.newLatLngZoom(at, m.cameraPosition.zoom + 2)); return@addOnMapClickListener true
                    }
                    val hit = if (drawing) null else m.queryRenderedFeatures(RectF(p.x - r, p.y - r, p.x + r, p.y + r), "sos", "pins").firstNotNullOfOrNull { it.getStringProperty("id") }
                    val help = if (drawing || hit != null) null else m.queryRenderedFeatures(RectF(p.x - r, p.y - r, p.x + r, p.y + r), "offers", "goals").firstOrNull { it.hasNonNullValueForProperty("id") || needed != null }
                    val offer = help?.takeIf { it.hasNonNullValueForProperty("id") }?.getStringProperty("id")
                    hit?.let(pin); if (offer != null) helped(offer) else help?.getStringProperty("need")?.let { needed?.invoke(it) }
                    // What stands on the map comes before the area under it.
                    val area = if (drawing || hit != null || help != null) null else m.queryRenderedFeatures(p, "area-fill").lastOrNull()?.getStringProperty("id")
                    val zone = if (drawing || hit != null || help != null || area != null) null else m.queryRenderedFeatures(p, "zone-fill").lastOrNull()?.getStringProperty("id")
                    area?.let { chosen?.invoke(it) }; zone?.let { zoned?.invoke(it) }; hit != null || help != null || area != null || zone != null
                }
                // The map waits after every tap in case a second one follows. Corners tapped quickly must all count.
                val taps = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
                    override fun onSingleTapUp(e: MotionEvent): Boolean { tap(m.projection.fromScreenLocation(PointF(e.x, e.y))); return false }
                }).apply { setOnDoubleTapListener(null) }
                val lift = 36 * density.density // above the finger, where it can be seen
                fun under(e: MotionEvent) = m.projection.fromScreenLocation(PointF(e.x, e.y - lift))
                val holds = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
                    override fun onLongPress(e: MotionEvent) {
                        val r = 18 * density.density
                        val id = if (drawing || drop == null) null else m.queryRenderedFeatures(RectF(e.x - r, e.y - r, e.x + r, e.y + r), "offers").firstOrNull { it.getBooleanProperty("movable") == true }?.getStringProperty("id")
                        if (id == null) { hold?.let { performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); it(m.projection.fromScreenLocation(PointF(e.x, e.y))) }; return }
                        held = Held(id, under(e))
                        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                        parent?.requestDisallowInterceptTouchEvent(true)
                        MotionEvent.obtain(e).let { it.action = MotionEvent.ACTION_CANCEL; onTouchEvent(it); it.recycle() } // the map lets go
                    }
                })
                var pulled: Pair<String, PointF>? = null // a handle, and how far beside its middle the finger is, so that nothing jumps
                @Suppress("ClickableViewAccessibility") setOnTouchListener { _, e ->
                    if (!drawing && e.actionMasked == MotionEvent.ACTION_DOWN && e.isButtonPressed(MotionEvent.BUTTON_SECONDARY)) { hold?.invoke(m.projection.fromScreenLocation(PointF(e.x, e.y))); return@setOnTouchListener true }
                    if (e.actionMasked == MotionEvent.ACTION_DOWN) pulled = marked()?.handles?.map { h -> m.projection.toScreenLocation(LatLng(h.lat, h.lng)).let { h.id to PointF(it.x - e.x, it.y - e.y) } }
                        ?.minByOrNull { it.second.length() }?.takeIf { it.second.length() < 30 * density.density }?.also { performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); parent?.requestDisallowInterceptTouchEvent(true) }
                    pulled?.let { (id, off) ->
                        if (e.actionMasked == MotionEvent.ACTION_MOVE) grab(id, m.projection.fromScreenLocation(PointF(e.x + off.x, e.y + off.y)))
                        if (e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) pulled = null
                        return@setOnTouchListener true
                    }
                    if (e.actionMasked != MotionEvent.ACTION_DOWN) look(15_000)
                    if (drawing) taps.onTouchEvent(e) else holds.onTouchEvent(e)
                    val h = held
                    if (h != null) when (e.actionMasked) {
                        MotionEvent.ACTION_MOVE -> held = Held(h.id, under(e))
                        MotionEvent.ACTION_UP -> { held = null; drop?.invoke(h.id, under(e)) }
                        MotionEvent.ACTION_CANCEL -> held = null
                    }
                    h != null
                }
            }
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val watch = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_START -> view.onStart()
                Lifecycle.Event.ON_RESUME -> view.onResume()
                Lifecycle.Event.ON_PAUSE -> view.onPause()
                Lifecycle.Event.ON_STOP -> view.onStop()
                else -> {}
            }
        }
        lifecycle.addObserver(watch)
        onDispose {
            lifecycle.removeObserver(watch)
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) view.onPause()
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) view.onStop()
            view.onDestroy()
        }
    }
    Box(modifier) {
        AndroidView({ view }, Modifier.fillMaxSize().semantics { contentDescription = t("Map") })
        if (marking) map?.let { Marked(it, draft, colorResource(R.color.go)) { moves } }
        if (aim != null) Icon(Icons.Default.MyLocation, null, Modifier.align(Alignment.Center).padding(bottom = with(density) { bottom.toDp() }).size(48.dp), colorResource(R.color.go))
    }
    SideEffect { aim?.at = { map?.cameraPosition?.target } }
    SideEffect {
        sight?.at = { map?.cameraPosition?.target }
        sight?.across = { map?.let { m -> m.projection.getMetersPerPixelAtLatitude(m.cameraPosition.target?.latitude ?: 0.0) * minOf(view.width, view.height - bottom) / density.density } }
    }

    val name = if (satellite) "map-photo" else if (isSystemInDarkTheme()) "map-dark" else "map-light"
    // A photo from above is dark by day too, so what is drawn on it has the colours of the night.
    val night = LocalConfiguration.current.let { now -> remember(context, now) { context.createConfigurationContext(Configuration(now).apply { uiMode = uiMode and Configuration.UI_MODE_NIGHT_MASK.inv() or Configuration.UI_MODE_NIGHT_YES }) } }
    val shades = if (satellite) night else context
    val grouped = LocalModel.current.grouped
    LaunchedEffect(map, name, grouped) { style = null; map?.setStyle(Style.Builder().fromUri("asset://$name.json")) { layers(it, shades, grouped); style = it } }
    LaunchedEffect(map, bottom) {
        val m = map ?: return@LaunchedEffect
        val edge = with(density) { 12.dp.roundToPx() }
        m.uiSettings.attributionGravity = Gravity.BOTTOM or Gravity.START
        m.uiSettings.setAttributionMargins(edge, 0, 0, bottom + edge)
        m.moveCamera(CameraUpdateFactory.newCameraPosition(CameraPosition.Builder(m.cameraPosition).padding(0.0, 0.0, 0.0, bottom.toDouble()).build()))
    }
    LaunchedEffect(map, marking) { map?.uiSettings?.apply { isDoubleTapGesturesEnabled = !marking; isQuickZoomGesturesEnabled = !marking } }
    var shown by remember { mutableStateOf(focus) }
    LaunchedEffect(map, focus) {
        val m = map ?: return@LaunchedEffect
        if (focus == null || focus === shown) return@LaunchedEffect
        shown = focus; look(15_000)
        val edge = with(density) { 56.dp.roundToPx() }
        // Into the part that the sheet leaves free, which also stays the middle for everything that follows.
        if (focus.at.size > 1) m.getCameraForLatLngBounds(LatLngBounds.Builder().includes(focus.at).build(), intArrayOf(edge, edge, edge, edge + bottom))?.let {
            m.animateCamera(CameraUpdateFactory.newCameraPosition(CameraPosition.Builder(it).zoom(min(it.zoom, 17.0)).padding(0.0, 0.0, 0.0, bottom.toDouble()).build()))
        }
        else focus.at.firstOrNull()?.let { m.animateCamera(CameraUpdateFactory.newLatLngZoom(it, max(16.0, m.cameraPosition.zoom))) }
    }
    var jumped by remember { mutableIntStateOf(follow) }
    LaunchedEffect(map, follow) {
        val m = map ?: return@LaunchedEffect
        if (follow != jumped) look(2000)
        if (follow != jumped && me != null) m.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(me.lat, me.lng), max(16.0, m.cameraPosition.zoom)))
        jumped = follow
    }
    LaunchedEffect(map, tracks, me?.lat, me?.lng, rest, held != null) {
        val m = map ?: return@LaunchedEffect
        if (!tracks || me == null || held != null) return@LaunchedEffect
        delay(max(0L, rest - SystemClock.elapsedRealtime()))
        m.easeCamera(CameraUpdateFactory.newLatLng(LatLng(me.lat, me.lng)), 800)
    }
    val signs = signs()
    LaunchedEffect(style, signs) { signs.forEach { (name, sign) -> style?.addImage(name, sign) } }
    LaunchedEffect(style, photo) { style?.addImage("face", round(photo, density.density, context.getColor(R.color.red))) }
    LaunchedEffect(style, path) {
        style?.getSourceAs<GeoJsonSource>("walked")?.setGeoJson(FeatureCollection.fromFeatures(path.filter { it.size > 1 }.map { l -> Feature.fromGeometry(LineString.fromLngLats(l.map { Point.fromLngLat(it.lng, it.lat) })) }))
    }
    LaunchedEffect(style, live, me, showJobs, layers, held) {
        val s = style ?: return@LaunchedEffect
        val l = live ?: return@LaunchedEffect
        fun set(id: String, list: List<Feature>) = s.getSourceAs<GeoJsonSource>(id)?.setGeoJson(FeatureCollection.fromFeatures(list))
        // Nobody can confirm what they can't see. What is not confirmed yet has no colour inside.
        set("grounds", (if (layers["heat"] && layers["heat.told"]) l.grounds else emptyList()).map { polygon(it.polygon).apply { addStringProperty("status", it.status) } })
        val zones = l.zones.filter { z -> layers.shows(z.found) && z.polygon.size > 2 && z.polygon.all { it.size == 2 } }
        set("filter", listOfNotNull(layers.area?.takeIf { it.size > 2 }?.let(::polygon)))
        set("zones", zones.map { z -> polygon(z.polygon).apply { addStringProperty("id", z.id); addStringProperty("kind", z.kind) } })
        // A name belongs to one point: an outline would get it again in every tile. On the lower edge it doesn't hide a report in the middle.
        set("zone-name", zones.map { z -> point(z.polygon.minOf { it[0] }, z.polygon.map { it[1] }.average()).apply { val kind = t(lookOf(z.kind).label); addStringProperty("name", if (picks || z.name == kind) kind else kind + "\n" + z.name) } })
        val areas = l.areas.filter { a -> (showJobs || layers.opened == a.found.key) && layers.shows(a.found) && a.polygon.orEmpty().let { p -> p.size > 2 && p.all { it.size == 2 } } }
        set("areas", areas.map { a -> polygon(a.polygon!!).apply { addStringProperty("id", a.id); addStringProperty("status", a.status); addBooleanProperty("mine", a.mine) } })
        set("area-name", areas.filter { it.status != "done" || areas.size <= 15 }.map { a -> val p = a.polygon!!; point(p.map { it[0] }.average(), p.map { it[1] }.average()).apply {
            addStringProperty("name", listOf(a.name.orEmpty(), t(if (a.status == "done") "Done" else if (a.mine) "You took it" else if (a.status == "taken") "Taken" else "Free to take")).filter { it.isNotEmpty() }.joinToString("\n")) } })
        val helpers = showJobs && l.staff
        // Whoever only waits is known to about a kilometre, so several may seem to stand in one spot. They are laid out beside each other.
        val taken = mutableMapOf<Pair<Double, Double>, Int>()
        fun apart(at: Pair<Double, Double>): LatLng { val n = taken.getOrDefault(at, 0); taken[at] = n + 1; return LatLng(at.first - 0.0015 * (n / 5), at.second + 0.002 * (n % 5)) }
        val places = l.offers.filter { helpers || layers.opened == it.found.key }.associate { o -> o.id to (held?.takeIf { it.id == o.id }?.at ?: apart(o.lat to o.lng)) }
        val spots = l.offers.filter { it.id in places && layers.shows(it.found) }.map { o -> point(places.getValue(o.id).latitude, places.getValue(o.id).longitude)
            .apply { addStringProperty("id", o.id); addStringProperty("job", o.job?.name.orEmpty()); addStringProperty("icon", o.job?.name ?: "CALL"); addBooleanProperty("movable", o.job != null && l.info.status == "active") } }.toMutableList()
        val needs = if (picks) emptyList() else l.needs.filter { layers.opened == it.found.key || showJobs && (it.status != "done" || layers.only != null) && (layers.shows(it.found) || !l.staff && it.mine?.status == "accepted") } // every searcher may take one on
        set("goals", needs.map { n -> point(n.lat, n.lng).apply { addStringProperty("need", n.id); addBooleanProperty("taken", n.status != "open"); addStringProperty("icon", "need ${if (kinds.any { it.first == n.kind }) n.kind else ""} ${n.status != "open"}") } })
        set("wanted", needs.mapNotNull { n -> n.polygon?.takeIf { it.size > 2 }?.let(::polygon)?.apply { addBooleanProperty("taken", n.status != "open") } })
        val ways = mutableListOf<Feature>()
        // With many people the lines to everybody who was only asked would cover the whole map.
        val asked = needs.sumOf { n -> n.people.count { it.status == "sent" } } <= 12
        if (l.staff && layers["needs:ways"]) for (n in needs) for (p in n.people) {
            val going = p.status == "accepted"
            if (!going && (p.status != "sent" || !asked)) continue
            val from = places[p.offer] ?: l.place(p)?.takeIf { going }?.let { at -> apart(at).also { spots += point(it.latitude, it.longitude).apply { addStringProperty("need", n.id); addStringProperty("job", "MOVING"); addStringProperty("icon", "MOVING"); addBooleanProperty("movable", false) } } } ?: continue
            ways += Feature.fromGeometry(LineString.fromLngLats(listOf(Point.fromLngLat(from.longitude, from.latitude), Point.fromLngLat(n.lng, n.lat)))).apply { addBooleanProperty("asked", !going) }
        }
        set("offers", spots); set("ways", ways)
        set("people", l.searchers.filter { layers.shows(it.found) && (me == null || it.id !in l.mine) }.map { p -> point(p.lat, p.lng).apply { addBooleanProperty("live", p.live); addStringProperty("icon", if (p.live) "walk" else "lost") } })
        val (sos, pins) = (l.pins.filter { layers.shows(it.found) && it.lat != null && it.lng != null && (layers.only != null || layers.opened == it.found.key || !it.hidden && it.status != "rejected") }).partition { it.type == "sos" && it.status in listOf("open", "verified") }
        for ((id, all) in listOf("sos" to sos, "pins" to pins)) set(id, all.map { p -> point(p.lat!!, p.lng!!).apply { addStringProperty("id", p.id); addStringProperty("icon", "pin ${if (p.type in pinIcons) p.type else ""}") } })
        val c = l.info
        set("seen", if (picks) emptyList() else listOf(point(c.seen_lat, c.seen_lng).apply { addStringProperty("label", t(if (c.vague) "Somewhere around here" else "Last seen here")) }))
        set("me", listOfNotNull(me?.let { point(it.lat, it.lng) }))
    }
    LaunchedEffect(style, here) { style?.getSourceAs<GeoJsonSource>("held")?.setGeoJson(FeatureCollection.fromFeatures(listOfNotNull(here?.let { point(it.latitude, it.longitude) }))) }
    val heat = layers["heat"] && layers["heat.app"]
    LaunchedEffect(style, live?.cells, heat, part) {
        val s = style ?: return@LaunchedEffect
        val at = part ?: map?.let { partOf(it, density.density) } ?: return@LaunchedEffect
        val cells = if (live == null || !heat) emptyMap() else live.cells
        val heat = withContext(Dispatchers.Default) { heat(cells, at, listOf(R.color.heat1, R.color.heat2, R.color.heat3, R.color.heat4).map(shades::getColor)) }
        if (!s.isFullyLoaded) return@LaunchedEffect
        s.removeLayer("heat"); s.removeSource("heat")
        if (heat != null) {
            s.addSource(ImageSource("heat", heat.first, heat.second))
            s.addLayerBelow(RasterLayer("heat", "heat").withProperties(rasterFadeDuration(0f)), "ground-line")
        }
    }
}

private fun point(lat: Double, lng: Double) = Feature.fromGeometry(Point.fromLngLat(lng, lat))
private fun polygon(p: List<List<Double>>) = Feature.fromGeometry(Polygon.fromLngLats(listOf((p + p.take(1)).filter { it.size == 2 }.map { Point.fromLngLat(it[1], it[0]) })))

/** The area being marked follows the finger, so it is drawn above the map, which has nothing to do meanwhile. */
@Composable private fun Marked(map: MapLibreMap, draft: () -> Outline?, go: androidx.compose.ui.graphics.Color, moves: () -> Int) {
    val icons = mapOf("middle" to painterResource(R.drawable.move), "turn" to painterResource(R.drawable.turn)); val white = androidx.compose.ui.graphics.Color.White
    androidx.compose.foundation.Canvas(Modifier.fillMaxSize().clipToBounds()) {
        moves()
        val o = draft() ?: return@Canvas
        fun at(lat: Double, lng: Double) = map.projection.toScreenLocation(LatLng(lat, lng)).let { Offset(it.x, it.y) }
        val p = o.polygon
        if (p.size > 2) {
            val path = Path().apply { p.forEachIndexed { i, c -> at(c[0], c[1]).let { if (i == 0) moveTo(it.x, it.y) else lineTo(it.x, it.y) } }; close() }
            drawPath(path, go, 0.2f); drawPath(path, go, style = Stroke(2.dp.toPx(), join = StrokeJoin.Round))
        }
        for (h in o.handles) {
            val c = at(h.lat, h.lng); val icon = icons[h.id]; val r = (if (icon == null) 10.dp else 16.dp).toPx()
            drawCircle(white, r + 2.5.dp.toPx(), c); drawCircle(go, r, c)
            if (icon != null) icon.intrinsicSize.let { size -> translate(c.x - size.width / 2, c.y - size.height / 2) { with(icon) { draw(size) } } }
        }
    }
}

/** What the markers carry, so that they can be told apart without their colour. The same icons as in the lists. */
@Composable private fun signs(): Map<String, Bitmap> {
    val density = LocalDensity.current; val white = androidx.compose.ui.graphics.Color.White
    val all = buildList {
        for ((type, icon) in pinIcons) add(Triple("pin $type", icon, white)); add(Triple("pin ", Icons.Default.Info, white))
        for (job in Help.Job.entries) add(Triple(job.name, iconOf(job), white)); add(Triple("CALL", iconOf(null), white))
        add(Triple("walk", Icons.AutoMirrored.Filled.DirectionsWalk, white)); add(Triple("lost", Icons.Default.WifiOff, white)); add(Triple("place", Icons.Default.LocationOn, white))
        for ((kind, icon) in kinds + ("" to iconOf(""))) for (taken in listOf(true, false)) add(Triple("need $kind $taken", icon, colorResource(if (taken) R.color.go else R.color.asked)))
    }
    val painters = all.map { (_, icon, _) -> rememberVectorPainter(icon) }
    return remember(density, white) {
        all.withIndex().associate { (i, sign) ->
            val size = with(density) { (if (sign.first.startsWith("need")) 18.dp else 15.dp).toPx() }; val out = ImageBitmap(size.toInt(), size.toInt())
            CanvasDrawScope().draw(density, LayoutDirection.Ltr, androidx.compose.ui.graphics.Canvas(out), Size(size, size)) { with(painters[i]) { draw(Size(size, size), colorFilter = ColorFilter.tint(sign.third)) } }
            sign.first to out.asAndroidBitmap()
        }
    }
}
private val crowds = listOf("people", "goals", "offers", "pins")
/** Closer than this the markers show what they are; from further away they are tiny dots, unless they are grouped. */
private const val NEAR = 12.8f
private fun layers(s: Style, context: Context, grouped: Boolean) {
    fun grown(full: Expression, tiny: Float) = if (grouped) full else interpolate(linear(), zoom(), stop(NEAR - 0.5f, literal(tiny)), stop(NEAR, full))
    fun shade(id: Int) = context.getColor(id)
    for (id in listOf("filter", "grounds", "zones", "areas", "zone-name", "area-name", "walked", "held", "ways", "wanted", "sos", "seen", "me")) s.addSource(GeoJsonSource(id))
    // For who likes it so, those close together are drawn as one with their number, until the map is near enough. A call for help never disappears in a crowd.
    for (id in crowds) s.addSource(GeoJsonSource(id, FeatureCollection.fromFeatures(emptyList()), GeoJsonOptions().withCluster(grouped).withClusterRadius(48).withClusterMaxZoom(13)))
    fun below(l: Layer) = if (s.getLayer("overlay-anchor") != null) s.addLayerBelow(l, "overlay-anchor") else s.addLayer(l)
    // Searched without the app: the same colour, but flat and dashed, because it is somebody's word.
    below(FillLayer("ground-fill", "grounds").withProperties(fillColor(shade(R.color.ground)), fillOpacity(0.32f)).withFilter(eq(get("status"), literal("verified"))))
    below(LineLayer("ground-line", "grounds").withProperties(lineColor(shade(R.color.ground)), lineWidth(2f), lineDasharray(arrayOf(2f, 2f))))
    val tone = match(get("kind"), color(shade(R.color.ink)), *zoneLooks.map { stop(it.kind, color(shade(it.color))) }.toTypedArray())
    below(FillLayer("zone-fill", "zones").withProperties(fillColor(tone), fillOpacity(match(get("kind"), literal(0.1f), stop("danger", literal(0.18f)), stop("closed", literal(0.18f))))))
    below(LineLayer("zone-line", "zones").withProperties(lineColor(tone), lineWidth(2f), lineDasharray(arrayOf(3f, 2f))))
    val state = switchCase(eq(get("status"), literal("done")), color(shade(R.color.live)), eq(get("status"), literal("taken")), color(shade(R.color.blue)), color(shade(R.color.ink)))
    val mine = eq(get("mine"), literal(true))
    below(LineLayer("filter", "filter").withProperties(lineColor(shade(R.color.blue)), lineWidth(2.5f), lineDasharray(arrayOf(3f, 2f))))
    below(FillLayer("area-fill", "areas").withProperties(fillColor(state), fillOpacity(switchCase(mine, literal(0.16f), literal(0.07f)))))
    below(LineLayer("area-line", "areas").withProperties(lineColor(state), lineOpacity(switchCase(mine, literal(1f), literal(0.6f))), lineWidth(switchCase(mine, literal(3f), literal(1.5f)))))
    fun label(id: String, source: String, field: String, size: Float) = SymbolLayer(id, source).withProperties(textField(get(field)), textFont(arrayOf("Noto Sans Bold")), textSize(size), textColor(shade(R.color.ink)), textHaloColor(shade(R.color.solid)), textHaloWidth(2f))
    fun dot(id: String, fill: PropertyValue<*>, radius: Float) =
        s.addLayer(CircleLayer(id, id).withProperties(fill, circleRadius(if (id in crowds) grown(literal(radius), 3f) else literal(radius)), circleStrokeColor(Color.WHITE), circleStrokeWidth(if (id in crowds) grown(literal(2.5f), 1f) else literal(2.5f))).withFilter(not(has("point_count"))))
    fun sign(id: String) = s.addLayer(SymbolLayer("$id-sign", id).withProperties(iconImage(get("icon")), iconAllowOverlap(true), iconIgnorePlacement(true)).withFilter(not(has("point_count"))).apply { if (id in crowds && !grouped) setMinZoom(NEAR) })
    fun crowd(id: String, shade: Int, icon: String) {
        sign(id)
        s.addLayer(CircleLayer("$id-crowd", id).withProperties(circleColor(shade(shade)), circleRadius(step(get("point_count"), literal(20f), stop(100, 24f))), circleStrokeColor(Color.WHITE), circleStrokeWidth(2.5f)).withFilter(has("point_count")))
        s.addLayer(SymbolLayer("$id-count", id).withProperties(textField(get("point_count_abbreviated")), textFont(arrayOf("Noto Sans Bold")), textSize(13f), textColor(Color.WHITE), textAllowOverlap(true), textIgnorePlacement(true), textOffset(arrayOf(0f, 0.55f)), iconImage(icon), iconOffset(arrayOf(0f, -8f)), iconAllowOverlap(true), iconIgnorePlacement(true)).withFilter(has("point_count")))
    }
    s.addLayer(LineLayer("walked", "walked").withProperties(lineColor(shade(R.color.blue)), lineWidth(2f), lineCap("round"), lineJoin("round")))
    s.addLayer(LineLayer("way-asked", "ways").withProperties(lineColor(shade(R.color.asked)), lineWidth(3f), lineDasharray(arrayOf(1.5f, 1.5f))).withFilter(eq(get("asked"), literal(true))))
    s.addLayer(LineLayer("way", "ways").withProperties(lineColor(shade(R.color.blue)), lineWidth(4f)).withFilter(eq(get("asked"), literal(false))))
    s.addLayer(CircleLayer("goals", "goals").withProperties(circleColor(Color.WHITE), circleRadius(grown(literal(13f), 2.5f)), circleStrokeColor(switchCase(eq(get("taken"), literal(true)), color(shade(R.color.go)), color(shade(R.color.asked)))), circleStrokeWidth(grown(literal(3f), 2f))).withFilter(not(has("point_count"))))
    dot("people", circleColor(switchCase(eq(get("live"), literal(true)), color(shade(R.color.live)), color(shade(R.color.gone)))), 11f)
    s.addLayer(label("area-name", "area-name", "name", 14f).apply { setMinZoom(NEAR) }) // from far away the names would cover each other
    s.addLayer(label("zone-name", "zone-name", "name", 13f).withProperties(textAnchor("bottom")).apply { setMinZoom(11f) })
    val wanted = switchCase(eq(get("taken"), literal(true)), color(shade(R.color.go)), color(shade(R.color.asked)))
    s.addLayer(FillLayer("wanted", "wanted").withProperties(fillColor(wanted), fillOpacity(0.12f)))
    s.addLayer(LineLayer("wanted-line", "wanted").withProperties(lineColor(wanted), lineWidth(2f)))
    s.addLayer(CircleLayer("offers", "offers").withProperties(
        circleColor(match(get("job"), color(shade(R.color.teal)), stop("FREE", color(shade(R.color.green))), stop("ASKED", color(shade(R.color.asked))), stop("MOVING", color(shade(R.color.blue))))),
        circleRadius(grown(switchCase(eq(get("movable"), literal(true)), literal(13f), literal(11f)), 3f)), circleStrokeColor(Color.WHITE), circleStrokeWidth(grown(literal(2.5f), 1f))).withFilter(not(has("point_count"))))
    dot("pins", circleColor(shade(R.color.violet)), 12f)
    crowd("people", R.color.live, "walk"); crowd("goals", R.color.asked, "place"); crowd("offers", R.color.green, "FREE"); crowd("pins", R.color.violet, "pin meeting")
    dot("sos", circleColor(shade(R.color.red)), 13f); sign("sos")
    s.addLayer(SymbolLayer("seen", "seen").withProperties(
        iconImage("face"), iconAllowOverlap(true), textField(get("label")), textFont(arrayOf("Noto Sans Bold")), textSize(14f), textAnchor(Property.TEXT_ANCHOR_TOP),
        textOffset(arrayOf(0f, 2f)), textColor(shade(R.color.ink)), textHaloColor(shade(R.color.solid)), textHaloWidth(2f), textAllowOverlap(true),
    ))
    dot("me", circleColor(shade(R.color.go)), 9f)
    // What can be pulled is above everything else.
    s.addLayer(CircleLayer("held", "held").withProperties(circleColor(shade(R.color.red)), circleRadius(10f), circleStrokeColor(Color.WHITE), circleStrokeWidth(2.5f)))
}

private fun round(photo: Bitmap?, density: Float, red: Int): Bitmap {
    val size = (52 * density).toInt(); val edge = 3 * density
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888); val c = Canvas(out)
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    c.drawCircle(size / 2f, size / 2f, size / 2f, p)
    p.color = red
    if (photo != null) p.shader = BitmapShader(photo, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
        val k = (size - 2 * edge) / min(photo.width, photo.height)
        setLocalMatrix(Matrix().apply { setScale(k, k); postTranslate((size - photo.width * k) / 2, (size - photo.height * k) / 2) })
    }
    c.drawCircle(size / 2f, size / 2f, size / 2f - edge, p)
    return out
}

/** One pixel per grid square, smoothed and laid on the map as an image, as on the web. */
/** The piece of the map for which walked ground is drawn: blocks of squares around what is seen, 2^k squares merged in each direction. */
private data class Part(val k: Int, val x: IntRange, val y: IntRange)
private fun partOf(m: MapLibreMap, density: Float): Part {
    val side = 512 * 2.0.pow(m.cameraPosition.zoom) * density / Geo.GRID // of one square, in pixels
    var k = 0; while (side * (1 shl k) < 3 && k < 12) k++ // merged only as far as a strip stays visible
    val b = m.projection.visibleRegion.latLngBounds
    val a = Geo.cell(b.latitudeNorth, b.longitudeWest); val z = Geo.cell(b.latitudeSouth, b.longitudeEast)
    fun blocks(from: Int, to: Int) = ((from shr k + 7) - 1 shl 7)..(((to shr k + 7) + 2 shl 7) - 1)
    return Part(k, blocks(a.x, z.x), blocks(a.y, z.y))
}
private fun heat(cells: Map<Cell, Int>, part: Part, shades: List<Int>): Pair<LatLngQuad, Bitmap>? {
    val (k, xs, ys) = part; val w = xs.last - xs.first + 1; val h = ys.last - ys.first + 1
    val colors = intArrayOf(0, *shades.toIntArray()); val level = IntArray(w * h)
    for ((c, passes) in cells) {
        val x = c.x shr k; val y = c.y shr k
        if (x in xs && y in ys) { val i = (y - ys.first) * w + x - xs.first; level[i] = max(level[i], passes.coerceIn(1, 4)) }
    }
    if (level.all { it == 0 }) return null
    val small = Bitmap.createBitmap(IntArray(w * h) { colors[level[it]] }, w, h, Bitmap.Config.ARGB_8888)
    val up = (2400 / max(w, h)).coerceIn(1, 6); val n = (1 shl k).toDouble()
    fun corner(x: Int, y: Int) = Geo.center(x * n - 0.5, y * n - 0.5).let { LatLng(it.first, it.second) }
    val (x0, y0) = xs.first to ys.first
    return LatLngQuad(corner(x0, y0), corner(x0 + w, y0), corner(x0 + w, y0 + h), corner(x0, y0 + h)) to Bitmap.createScaledBitmap(small, w * up, h * up, true)
}
