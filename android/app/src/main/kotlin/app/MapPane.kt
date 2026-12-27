package app

import android.content.Context
import android.graphics.*
import android.view.Gravity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import core.Cell
import core.Fix
import core.Geo
import core.Live
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngQuad
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression.*
import org.maplibre.android.style.layers.*
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.style.sources.ImageSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point
import org.maplibre.geojson.Polygon

/** `onCenter`: the map picks a place, so it reports its center and leaves the photo out. `bottom`: pixels covered by the sheet. */
@Composable fun MapPane(
    live: Live, me: Fix?, modifier: Modifier = Modifier, photo: Bitmap? = null, satellite: Boolean = false, follow: Int = 0, showJobs: Boolean = false, bottom: Int = 0,
    onCenter: ((LatLng) -> Unit)? = null,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val picks = onCenter != null
    val report by rememberUpdatedState(onCenter)
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var style by remember { mutableStateOf<Style?>(null) }
    val view = remember {
        MapLibre.getInstance(context)
        val at = if (me != null) LatLng(me.lat, me.lng) else LatLng(live.info.seen_lat, live.info.seen_lng)
        val options = MapLibreMapOptions.createFromAttributes(context).textureMode(picks) // a second map must not shine through the first
            .camera(CameraPosition.Builder().target(at).zoom(if (live.info.vague) 11.0 else 14.0).build())
            .logoEnabled(false).compassEnabled(false).rotateGesturesEnabled(false).tiltGesturesEnabled(false).maxZoomPreference(19.0)
        MapView(context, options).apply { onCreate(null); getMapAsync { m -> map = m; m.addOnCameraMoveListener { m.cameraPosition.target?.let { report?.invoke(it) } } } }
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
    AndroidView({ view }, modifier.semantics { contentDescription = t("Map") })

    val name = if (satellite) "map-photo" else if (isSystemInDarkTheme()) "map-dark" else "map-light"
    LaunchedEffect(map, name) { style = null; map?.setStyle(Style.Builder().fromUri("asset://$name.json")) { layers(it, context); style = it } }
    LaunchedEffect(map, bottom) {
        val m = map ?: return@LaunchedEffect
        val edge = with(density) { 12.dp.roundToPx() }
        m.uiSettings.attributionGravity = Gravity.BOTTOM or Gravity.START
        m.uiSettings.setAttributionMargins(edge, 0, 0, bottom + edge)
        if (bottom > 0) m.moveCamera(CameraUpdateFactory.newCameraPosition(CameraPosition.Builder(m.cameraPosition).padding(0.0, 0.0, 0.0, bottom.toDouble()).build()))
    }
    var jumped by remember { mutableIntStateOf(follow) }
    LaunchedEffect(follow) {
        val m = map ?: return@LaunchedEffect
        if (follow != jumped && me != null) m.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(me.lat, me.lng), max(16.0, m.cameraPosition.zoom)))
        jumped = follow
    }
    LaunchedEffect(style, photo) { style?.addImage("face", round(photo, density.density, context.getColor(R.color.red))) }
    LaunchedEffect(style, live, me, showJobs) {
        val s = style ?: return@LaunchedEffect
        fun set(id: String, list: List<Feature>) = s.getSourceAs<GeoJsonSource>(id)?.setGeoJson(FeatureCollection.fromFeatures(list))
        fun point(lat: Double, lng: Double) = Feature.fromGeometry(Point.fromLngLat(lng, lat))
        fun polygon(p: List<List<Double>>) = Feature.fromGeometry(Polygon.fromLngLats(listOf((p + p.take(1)).filter { it.size == 2 }.map { Point.fromLngLat(it[1], it[0]) })))
        set("grounds", live.grounds.filter { it.status == "verified" }.map { polygon(it.polygon) })
        set("areas", if (showJobs) live.areas.mapNotNull { a -> a.polygon?.let(::polygon) } else emptyList())
        set("people", live.searchers.filter { me == null || it.id !in live.mine }.map { p -> point(p.lat, p.lng).apply { addBooleanProperty("live", p.live) } })
        set("pins", live.pins.filter { it.lat != null && it.lng != null && !it.hidden && it.status != "rejected" }
            .map { p -> point(p.lat!!, p.lng!!).apply { addBooleanProperty("urgent", p.type == "sos" && p.status == "open") } })
        set("seen", if (picks) emptyList() else listOf(point(live.info.seen_lat, live.info.seen_lng).apply { addStringProperty("label", t(if (live.info.vague) "Somewhere around here" else "Last seen here")) }))
        set("me", listOfNotNull(me?.let { point(it.lat, it.lng) }))
    }
    LaunchedEffect(style, live.cells) {
        val s = style ?: return@LaunchedEffect
        val heat = withContext(Dispatchers.Default) { heat(live.cells, listOf(R.color.heat1, R.color.heat2, R.color.heat3, R.color.heat4).map(context::getColor)) }
        if (!s.isFullyLoaded) return@LaunchedEffect
        s.removeLayer("heat"); s.removeSource("heat")
        if (heat != null) {
            s.addSource(ImageSource("heat", heat.first, heat.second))
            s.addLayerBelow(RasterLayer("heat", "heat").withProperties(rasterFadeDuration(0f)), "ground-line")
        }
    }
}

private fun layers(s: Style, context: Context) {
    fun shade(id: Int) = context.getColor(id)
    for (id in listOf("grounds", "areas", "people", "pins", "seen", "me")) s.addSource(GeoJsonSource(id))
    fun below(l: Layer) = if (s.getLayer("overlay-anchor") != null) s.addLayerBelow(l, "overlay-anchor") else s.addLayer(l)
    // Searched without the app: the same colour, but flat and dashed, because it is somebody's word.
    below(FillLayer("ground-fill", "grounds").withProperties(fillColor(shade(R.color.ground)), fillOpacity(0.32f)))
    below(LineLayer("ground-line", "grounds").withProperties(lineColor(shade(R.color.ground)), lineWidth(2f), lineDasharray(arrayOf(2f, 2f))))
    below(LineLayer("area-line", "areas").withProperties(lineColor(shade(R.color.go)), lineWidth(2.5f)))
    fun dot(id: String, fill: PropertyValue<*>, radius: Float) =
        s.addLayer(CircleLayer(id, id).withProperties(fill, circleRadius(radius), circleStrokeColor(Color.WHITE), circleStrokeWidth(2.5f)))
    dot("people", circleColor(switchCase(eq(get("live"), literal(true)), color(shade(R.color.live)), color(shade(R.color.gone)))), 7f)
    dot("pins", circleColor(switchCase(eq(get("urgent"), literal(true)), color(shade(R.color.red)), color(shade(R.color.violet)))), 8f)
    s.addLayer(SymbolLayer("seen", "seen").withProperties(
        iconImage("face"), iconAllowOverlap(true), textField(get("label")), textFont(arrayOf("Noto Sans Bold")), textSize(14f), textAnchor(Property.TEXT_ANCHOR_TOP),
        textOffset(arrayOf(0f, 2f)), textHaloColor(Color.WHITE), textHaloWidth(2f), textAllowOverlap(true),
    ))
    dot("me", circleColor(shade(R.color.go)), 9f)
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
private fun heat(cells: Map<Cell, Int>, shades: List<Int>): Pair<LatLngQuad, Bitmap>? {
    if (cells.isEmpty()) return null
    val x0 = cells.keys.minOf { it.x }; val x1 = cells.keys.maxOf { it.x }; val y0 = cells.keys.minOf { it.y }; val y1 = cells.keys.maxOf { it.y }
    var k = 0
    while (max(x1 - x0, y1 - y0) shr k > 1400) k++
    val gx = (x0 shr k) - 2; val gy = (y0 shr k) - 2; val w = (x1 shr k) - gx + 3; val h = (y1 shr k) - gy + 3
    val colors = intArrayOf(0, *shades.toIntArray())
    val level = IntArray(w * h)
    for ((c, passes) in cells) { val i = ((c.y shr k) - gy) * w + (c.x shr k) - gx; level[i] = max(level[i], passes.coerceIn(1, 4)) }
    val small = Bitmap.createBitmap(IntArray(w * h) { colors[level[it]] }, w, h, Bitmap.Config.ARGB_8888)
    val up = (2000 / max(w, h)).coerceIn(1, 6); val n = (1 shl k).toDouble()
    fun corner(x: Int, y: Int) = Geo.center(x * n - 0.5, y * n - 0.5).let { LatLng(it.first, it.second) }
    return LatLngQuad(corner(gx, gy), corner(gx + w, gy), corner(gx + w, gy + h), corner(gx, gy + h)) to Bitmap.createScaledBitmap(small, w * up, h * up, true)
}
