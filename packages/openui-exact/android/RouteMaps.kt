@file:Suppress("DEPRECATION")

package dev.openui.routes

import android.content.Context
import android.graphics.*
import android.os.Bundle
import android.view.View
import dev.exact.canvas.ExactExtension
import dev.exact.canvas.ExtensionContext
import dev.exact.canvas.ViewLifecycle
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.annotations.IconFactory
import org.maplibre.android.annotations.MarkerOptions
import org.maplibre.android.annotations.PolylineOptions
import org.maplibre.android.camera.CameraUpdateFactory as Camera
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import kotlin.math.ceil

class RouteMaps(context: ExtensionContext) : ExactExtension(context) {
    private val routes = mutableMapOf<View, Route>()
    override fun later(name: String, args: JSONObject, reply: (JSONObject) -> Unit) =
        reply(JSONObject().put("error", "NotSupportedError"))

    override fun view(tag: String, session: String, id: String, context: Context, props: JSONObject, emit: (String, String) -> Unit): View {
        require(tag == "openui-map")
        MapLibre.getInstance(context.applicationContext)
        val view = MapView(context, MapLibreMapOptions.createFromAttributes(context).textureMode(true))
        routes[view] = Route(view, props, emit)
        return view
    }

    override fun update(view: View, props: JSONObject) {
        routes[view]?.apply { this.props = props; render() }
    }

    override fun destroyView(view: View) { routes.remove(view) }

    override fun viewLifecycle(view: View, event: ViewLifecycle, state: Bundle?) {
        val route = routes[view] ?: return
        val surface = route.view
        when (event) {
            ViewLifecycle.CREATE -> {
                surface.onCreate(state)
                surface.getMapAsync { map ->
                    if (routes[view] !== route) return@getMapAsync
                    map.setStyle("https://tiles.openfreemap.org/styles/positron") {
                        if (routes[view] === route) route.start(map)
                    }
                }
            }
            ViewLifecycle.START -> surface.onStart()
            ViewLifecycle.RESUME -> surface.onResume()
            ViewLifecycle.PAUSE -> surface.onPause()
            ViewLifecycle.STOP -> surface.onStop()
            ViewLifecycle.DESTROY -> {
                route.map = null
                surface.onDestroy()
            }
            ViewLifecycle.SAVE_INSTANCE_STATE -> state?.let { surface.onSaveInstanceState(it) }
            ViewLifecycle.LOW_MEMORY -> surface.onLowMemory()
        }
    }
}

private class Route(val view: MapView, var props: JSONObject, val emit: (String, String) -> Unit) {
    var map: MapLibreMap? = null
    private var geography = ""
    private var selected = ""
    private var command = ""
    private var points = listOf<LatLng>()
    private val density = view.resources.displayMetrics.density

    fun start(ready: MapLibreMap) {
        map = ready
        ready.setOnMarkerClickListener { marker ->
            marker.title?.let { emit("change", it) }
            true
        }
        view.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
            if (r-l != or-ol || b-t != ob-ot) fit()
        }
        render()
        emit("load", "")
    }

    private fun fit() {
        val active = map ?: return
        if (points.isEmpty() || view.width == 0 || view.height == 0) return
        val padding = minOf((48 * density).toInt(), view.width / 5, view.height / 5)
        active.moveCamera(if (points.all { it == points.first() }) Camera.newLatLngZoom(points.first(), 14.0)
            else Camera.newLatLngBounds(LatLngBounds.Builder().includes(points).build(), padding))
    }

    private fun icon(label: String, color: Int) = with(Paint(Paint.ANTI_ALIAS_FLAG)) {
        textSize = 13f * density
        typeface = Typeface.DEFAULT_BOLD
        val title = if (label.length > 16) label.take(15) + "…" else label
        val w = ceil(measureText(title) + 24 * density).toInt()
        val h = ceil(34 * density).toInt()
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val box = RectF(0f, 0f, w.toFloat(), h.toFloat())
        this.color = Color.WHITE
        canvas.drawRoundRect(box, h/2f, h/2f, this)
        box.inset(2*density, 2*density)
        this.color = color
        canvas.drawRoundRect(box, h/2f, h/2f, this)
        this.color = Color.WHITE
        textAlign = Paint.Align.CENTER
        canvas.drawText(title, w/2f, (h-ascent()-descent())/2f, this)
        IconFactory.getInstance(view.context).fromBitmap(bitmap)
    }

    fun render() {
        val active = map ?: return
        val next = props.optString("geography")
        val label = props.optString("selection")
        val changed = next != geography
        if (changed || selected != label) {
            geography = next
            selected = label
            val data = JSONObject(next)
            val color = if (data.getString("mode") == "rail") Color.rgb(18,87,214) else Color.rgb(204,71,5)
            val path = data.getJSONArray("route")
            val line = List(path.length()) {
                val pair = path.getJSONArray(it)
                LatLng(pair.getDouble(1), pair.getDouble(0))
            }
            active.clear()
            if (line.size >= 2) {
                active.addPolyline(PolylineOptions().addAll(line).width(10f).color(Color.WHITE))
                active.addPolyline(PolylineOptions().addAll(line).width(6f).color(color))
            }
            val stops = data.getJSONArray("markers")
            val pins = List(stops.length()) {
                val stop = stops.getJSONObject(it)
                val point = LatLng(stop.getDouble("lat"), stop.getDouble("lon"))
                val name = stop.getString("label")
                val badge = icon(name, if (name == selected) color else Color.rgb(20,35,58))
                active.addMarker(MarkerOptions().position(point).title(name).icon(badge))
                if (!changed && name == selected && !active.projection.visibleRegion.latLngBounds.contains(point)) {
                    active.easeCamera(Camera.newLatLng(point), 300)
                }
                point
            }
            points = pins + line
            if (changed) fit()
        }
        val op = props.optString("cameraCommand")
        if (op.isEmpty() || op == command) return
        command = op
        when (op.substringBefore(':')) {
            "in" -> {
                val focus = active.markers.firstOrNull { it.title == selected }?.position
                active.easeCamera(if (focus == null) Camera.zoomIn()
                    else Camera.newLatLngZoom(focus, active.cameraPosition.zoom + 1), 350)
            }
            "out" -> active.easeCamera(Camera.zoomOut(), 350)
            "fit" -> fit()
        }
    }
}
