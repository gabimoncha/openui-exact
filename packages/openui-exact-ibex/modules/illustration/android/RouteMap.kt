package exact.local.illustration

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import android.view.GestureDetector
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.OverScroller
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asinh
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sinh
import kotlin.math.tan

// `openui-map`: the Map component's route on OpenStreetMap. MapLibre's
// Android SDK (packages/openui-exact/android/RouteMaps.kt) ships native shared
// objects, which Exact 3's Android module builder refuses, so this draws the
// validated markers and route on a Web Mercator canvas with visible street
// tiles and an offline grid. Drag pans, pinch and double-tap zoom, a
// tap on a marker emits `picked(label)`. `command` takes "in", "out" or "fit",
// optionally with a ":nonce" suffix so the same operation can repeat.

private const val MAX_MARKERS = 64
private const val MAX_ROUTE = 2_048
private const val MAX_ZOOM = 19.0

internal class Geography(val markers: List<Pair<String, PointF>>, val route: List<PointF>, val rail: Boolean) {
    val all: List<PointF> = markers.map { it.second } + route

    companion object {
        private fun valid(lon: Double, lat: Double) = lon.isFinite() && lat.isFinite() && abs(lon) <= 180 && abs(lat) <= 85.05112878

        /** Web Mercator in world units (0..1), unwrapped about `origin` so a route crossing 180° stays whole. */
        fun project(lon: Double, lat: Double, origin: Double): PointF {
            val unwrapped = ((lon - origin + 540) % 360) - 180 + origin
            val x = (unwrapped + 180) / 360
            val y = (1 - asinh(tan(lat * PI / 180)) / PI) / 2
            return PointF(x.toFloat(), y.toFloat())
        }

        fun latitude(y: Double): Double = atan(sinh(PI * (1 - 2 * y))) * 180 / PI

        fun parse(raw: String): Geography? {
            if (raw.isBlank() || raw.length > 262_144) return null
            val root = try { JSONObject(raw) } catch (_: Exception) { return null }
            val rawMarkers = root.optJSONArray("markers") ?: return null
            val seen = HashSet<String>()
            val stops = ArrayList<Triple<String, Double, Double>>()
            for (i in 0 until rawMarkers.length()) {
                val m = rawMarkers.optJSONObject(i) ?: continue
                val label = m.optString("label", "")
                val lat = m.optDouble("lat", Double.NaN); val lon = m.optDouble("lon", Double.NaN)
                if (label.isBlank() || label.length > 64 || !seen.add(label) || !valid(lon, lat)) continue
                stops += Triple(label, lon, lat)
                if (stops.size == MAX_MARKERS) break
            }
            if (stops.isEmpty()) return null
            val origin = stops[0].second
            val rawRoute = root.optJSONArray("route")
            var route = emptyList<PointF>()
            if (rawRoute != null && rawRoute.length() in 2..MAX_ROUTE) {
                val line = ArrayList<PointF>(rawRoute.length())
                for (i in 0 until rawRoute.length()) {
                    val p = rawRoute.optJSONArray(i)
                    if (p == null || p.length() != 2) { line.clear(); break }
                    val lon = p.optDouble(0, Double.NaN); val lat = p.optDouble(1, Double.NaN)
                    // Never draw shortcuts through malformed geometry: drop the whole line.
                    if (!valid(lon, lat)) { line.clear(); break }
                    line += project(lon, lat, origin)
                }
                route = line
            }
            return Geography(stops.map { it.first to project(it.second, it.third, origin) }, route, root.optString("mode") == "rail")
        }
    }
}

internal class RouteMapView(context: Context, private val picked: (String) -> Unit, private val sized: (Float, Float) -> Unit) : View(context) {
    private val density = resources.displayMetrics.density
    private var geo: Geography? = null
    private var geographyRaw = ""
    private var selected = ""
    private var command: String? = null
    private val streets = StreetTiles(this)

    // Camera: the world point at the view's centre and a zoom level (256dp tiles).
    private var cx = 0.5
    private var cy = 0.5
    private var zoom = 1.0
    private var fitted = true
    private var camera: ValueAnimator? = null
    private val scroller = OverScroller(context)
    private var flingCx = 0.0
    private var flingCy = 0.0

    private val routePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
    }
    private val casing = Paint(routePaint)
    private val grid = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = density }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val label = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
        textSize = 13 * density; typeface = Typeface.create(Typeface.DEFAULT, 600, false); textAlign = Paint.Align.CENTER
    }
    private val small = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply { textSize = 11 * density }
    private val path = Path()
    private val pins = ArrayList<Pair<String, RectF>>()
    private var lastSize = 0f to 0f

    private val targets = VirtualTargets(this,
        items = { pins.map { it.first to RectF(it.second) } },
        selected = { it == selected },
        activate = { picked(it) },
    )

    private val dark: Boolean
        get() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private val scale: Double get() = 256.0 * density * 2.0.pow(zoom)

    init {
        isClickable = true
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    fun update(geography: String, selection: String, op: String) {
        val firstMount = command == null
        if (geography != geographyRaw) {
            geographyRaw = geography
            geo = Geography.parse(geography)
            fit(animated = false)
        }
        if (selection != selected) {
            selected = selection
            if (!firstMount) reveal(selection)
        }
        // A remounted view must not replay the last camera command.
        if (firstMount) command = op
        else if (op != command) {
            command = op
            when (op.substringBefore(':').trim()) {
                "in" -> zoomTo(zoom + 1, focus() ?: PointF(cx.toFloat(), cy.toFloat()))
                "out" -> zoomTo(zoom - 1, null)
                "fit" -> fit(animated = true)
            }
        }
        contentDescription = geo?.let { g ->
            "Route map, ${g.markers.size} stop${if (g.markers.size == 1) "" else "s"}" + (if (selected.isNotEmpty()) ", $selected selected" else "")
        } ?: "No valid map coordinates"
        invalidate()
    }

    private fun focus(): PointF? = geo?.markers?.firstOrNull { it.first == selected }?.second

    // Camera ------------------------------------------------------------------

    private fun limits(): Pair<Double, Double> {
        val fit = fitZoom() ?: return 0.0 to MAX_ZOOM
        return max(0.0, fit - 3) to MAX_ZOOM
    }

    private fun bounds(): RectF? {
        val g = geo ?: return null
        val b = RectF(g.all[0].x, g.all[0].y, g.all[0].x, g.all[0].y)
        for (p in g.all) b.union(p.x, p.y)
        return b
    }

    private fun fitZoom(): Double? {
        val b = bounds() ?: return null
        if (width == 0 || height == 0) return null
        val pad = min(48 * density, min(width / 5f, height / 5f))
        val top = 36 * density // room for the label above the northernmost pin
        val w = max(b.width().toDouble(), 1e-9); val h = max(b.height().toDouble(), 1e-9)
        val z = log2(min((width - 2 * pad) / w, (height - 2 * pad - top) / h) / (256.0 * density))
        return z.coerceIn(0.0, if (b.width() == 0f && b.height() == 0f) 14.0 else 17.0)
    }

    private fun fit(animated: Boolean) {
        val b = bounds() ?: return
        val z = fitZoom() ?: run { fitted = true; cx = b.centerX().toDouble(); cy = b.centerY().toDouble(); return }
        // Shift down by half the label room so pins sit centred under their labels.
        val tx = b.centerX().toDouble()
        val ty = b.centerY().toDouble() - (18 * density) / (256.0 * density * 2.0.pow(z))
        move(tx, ty, z, animated)
        fitted = true
    }

    private fun reveal(name: String) {
        val p = geo?.markers?.firstOrNull { it.first == name }?.second ?: return
        if (width == 0 || height == 0) return
        val s = toScreen(p)
        val inset = 24 * density
        if (s.x in inset..(width - inset) && s.y in (inset * 2)..(height - inset)) return
        move(p.x.toDouble(), p.y.toDouble(), zoom, animated = true)
        fitted = false
    }

    private fun zoomTo(target: Double, about: PointF?) {
        val (lo, hi) = limits()
        val z = target.coerceIn(lo, hi)
        move(about?.x?.toDouble() ?: cx, about?.y?.toDouble() ?: cy, z, animated = true)
        fitted = false
    }

    private fun move(x: Double, y: Double, z: Double, animated: Boolean) {
        camera?.cancel()
        scroller.forceFinished(true)
        if (!animated || !ValueAnimator.areAnimatorsEnabled() || width == 0) {
            cx = x; cy = y; zoom = z; clamp(); invalidate(); targets.invalidateTargets(); return
        }
        val x0 = cx; val y0 = cy; val z0 = zoom
        camera = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 320
            interpolator = DecelerateInterpolator(1.6f)
            addUpdateListener {
                val t = it.animatedFraction.toDouble()
                zoom = z0 + (z - z0) * t
                cx = x0 + (x - x0) * t
                cy = y0 + (y - y0) * t
                clamp()
                invalidate()
                if (t >= 1.0) targets.invalidateTargets()
            }
            start()
        }
    }

    /** Keep some of the route on screen. */
    private fun clamp() {
        val b = bounds() ?: return
        if (width == 0) return
        val hw = width / 2.0 / scale; val hh = height / 2.0 / scale
        cx = cx.coerceIn(b.left - hw * 0.8, b.right + hw * 0.8)
        cy = cy.coerceIn(b.top - hh * 0.8, b.bottom + hh * 0.8)
    }

    private fun toScreen(p: PointF): PointF = PointF(
        ((p.x - cx) * scale + width / 2.0).toFloat(),
        ((p.y - cy) * scale + height / 2.0).toFloat(),
    )

    // Gestures ----------------------------------------------------------------

    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean {
            camera?.cancel()
            scroller.forceFinished(true)
            return geo != null
        }

        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
            parent?.requestDisallowInterceptTouchEvent(true)
            cx += dx / scale; cy += dy / scale
            fitted = false
            clamp(); invalidate()
            return true
        }

        override fun onFling(e1: MotionEvent?, e2: MotionEvent, vx: Float, vy: Float): Boolean {
            if (!ValueAnimator.areAnimatorsEnabled()) return false
            flingCx = cx; flingCy = cy
            scroller.fling(0, 0, -vx.toInt(), -vy.toInt(), -1_000_000, 1_000_000, -1_000_000, 1_000_000)
            postInvalidateOnAnimation()
            return true
        }

        override fun onSingleTapUp(e: MotionEvent): Boolean {
            val hit = pinAt(e.x, e.y) ?: return false
            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            performClick()
            picked(hit)
            return true
        }

        override fun onDoubleTap(e: MotionEvent): Boolean {
            if (pinAt(e.x, e.y) != null) return false
            zoomAt(e.x, e.y, 1.0, animated = true)
            return true
        }
    })

    private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
            parent?.requestDisallowInterceptTouchEvent(true)
            return geo != null
        }

        override fun onScale(detector: ScaleGestureDetector): Boolean {
            zoomAt(detector.focusX, detector.focusY, log2(detector.scaleFactor.toDouble()), animated = false)
            return true
        }
    }).apply { isQuickScaleEnabled = false }

    /** Zoom by `dz` keeping the world point under (px, py) fixed. */
    private fun zoomAt(px: Float, py: Float, dz: Double, animated: Boolean) {
        val (lo, hi) = limits()
        val z = (zoom + dz).coerceIn(lo, hi)
        val wx = cx + (px - width / 2.0) / scale
        val wy = cy + (py - height / 2.0) / scale
        val next = 256.0 * density * 2.0.pow(z)
        fitted = false
        move(wx - (px - width / 2.0) / next, wy - (py - height / 2.0) / next, z, animated)
    }

    override fun computeScroll() {
        if (scroller.computeScrollOffset()) {
            cx = flingCx + scroller.currX / scale
            cy = flingCy + scroller.currY / scale
            clamp()
            postInvalidateOnAnimation()
            if (scroller.isFinished) targets.invalidateTargets()
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (geo == null) return false
        pinch.onTouchEvent(event)
        if (!pinch.isInProgress) gestures.onTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
            parent?.requestDisallowInterceptTouchEvent(false)
            targets.invalidateTargets()
        }
        return true
    }

    override fun performClick(): Boolean { super.performClick(); return true }

    private fun pinAt(x: Float, y: Float): String? {
        val slop = 8 * density
        for ((name, box) in pins.asReversed()) {
            if (x >= box.left - slop && x <= box.right + slop && y >= box.top - slop && y <= box.bottom + slop) return name
        }
        return null
    }

    // Layout ------------------------------------------------------------------

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = when (MeasureSpec.getMode(widthMeasureSpec)) {
            MeasureSpec.UNSPECIFIED -> (360 * density).toInt()
            else -> MeasureSpec.getSize(widthMeasureSpec)
        }
        val want = (w / 1.8f).coerceIn(200 * density, 420 * density).toInt()
        val h = when (MeasureSpec.getMode(heightMeasureSpec)) {
            MeasureSpec.EXACTLY -> MeasureSpec.getSize(heightMeasureSpec)
            MeasureSpec.AT_MOST -> min(want, MeasureSpec.getSize(heightMeasureSpec))
            else -> want
        }
        setMeasuredDimension(max(w, 1), max(h, 1))
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        if (fitted) fit(animated = false) else { clamp(); invalidate() }
        val widthDp = w / density
        val heightDp = (widthDp / 1.8f).coerceIn(200f, 420f)
        if (widthDp > 0 && (abs(lastSize.first - widthDp) >= 0.5f || abs(lastSize.second - heightDp) >= 0.5f)) {
            lastSize = widthDp to heightDp
            sized(widthDp, heightDp)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        invalidate()
    }

    // Drawing -----------------------------------------------------------------

    private fun routeColour(night: Boolean, rail: Boolean) = when {
        rail && night -> Color.rgb(96, 150, 255)
        rail -> Color.rgb(18, 87, 214)
        night -> Color.rgb(255, 128, 64)
        else -> Color.rgb(204, 71, 5)
    }

    override fun onDraw(canvas: Canvas) {
        val night = dark
        val background = Palette.role("-exact-secondary-background", night)
        canvas.drawColor(background)
        val g = geo
        val muted = Palette.role("-exact-secondary-label", night)
        if (g == null) {
            small.color = muted; small.textAlign = Paint.Align.CENTER
            canvas.drawText("No valid map coordinates", width / 2f, height / 2f, small)
            pins.clear()
            return
        }
        drawGraticule(canvas, night)
        streets.draw(canvas, cx, cy, zoom, scale)
        val colour = routeColour(night, g.rail)
        if (g.route.size >= 2) {
            path.rewind()
            g.route.forEachIndexed { i, p ->
                val s = toScreen(p)
                if (i == 0) path.moveTo(s.x, s.y) else path.lineTo(s.x, s.y)
            }
            casing.color = if (night) Color.rgb(10, 10, 12) else Color.WHITE
            casing.strokeWidth = 8 * density
            canvas.drawPath(path, casing)
            routePaint.color = colour
            routePaint.strokeWidth = 4.5f * density
            canvas.drawPath(path, routePaint)
            if (g.rail) {
                // Sleepers: a dashed white centre line reads as track at every zoom.
                casing.color = if (night) Color.rgb(10, 10, 12) else Color.WHITE
                casing.strokeWidth = 1.5f * density
                casing.pathEffect = android.graphics.DashPathEffect(floatArrayOf(6 * density, 6 * density), 0f)
                canvas.drawPath(path, casing)
                casing.pathEffect = null
            }
        }
        drawPins(canvas, g, colour, night)
        drawScale(canvas, night)
        drawAttribution(canvas, night)
        targets.focusedBox()?.let { box ->
            grid.color = Palette.role("-exact-system-blue", night); grid.strokeWidth = 2 * density
            canvas.drawRoundRect(RectF(box).apply { inset(-3 * density, -3 * density) }, 12 * density, 12 * density, grid)
            grid.strokeWidth = density
        }
    }

    private fun niceStep(raw: Double): Double {
        val exp = floor(log10(raw))
        val base = 10.0.pow(exp)
        val f = raw / base
        return base * when { f <= 1 -> 1.0; f <= 2 -> 2.0; f <= 5 -> 5.0; else -> 10.0 }
    }

    private fun drawGraticule(canvas: Canvas, night: Boolean) {
        grid.color = if (night) Color.argb(40, 255, 255, 255) else Color.argb(28, 20, 35, 58)
        val degPerPx = 360.0 / scale
        val step = niceStep(degPerPx * 96 * density).coerceAtMost(30.0)
        val west = (cx - width / 2.0 / scale) * 360 - 180
        val east = (cx + width / 2.0 / scale) * 360 - 180
        var lon = floor(west / step) * step
        var guard = 0
        while (lon <= east && guard++ < 200) {
            val x = (((lon + 180) / 360 - cx) * scale + width / 2.0).toFloat()
            canvas.drawLine(x, 0f, x, height.toFloat(), grid)
            lon += step
        }
        val north = Geography.latitude((cy - height / 2.0 / scale).coerceIn(0.0, 1.0))
        val south = Geography.latitude((cy + height / 2.0 / scale).coerceIn(0.0, 1.0))
        var lat = floor(south / step) * step
        guard = 0
        while (lat <= north && guard++ < 200) {
            if (abs(lat) < 85.05) {
                val y = Geography.project(0.0, lat, 0.0).y
                val sy = ((y - cy) * scale + height / 2.0).toFloat()
                canvas.drawLine(0f, sy, width.toFloat(), sy, grid)
            }
            lat += step
        }
    }

    private fun drawPins(canvas: Canvas, g: Geography, colour: Int, night: Boolean) {
        pins.clear()
        val idle = if (night) Color.rgb(58, 70, 92) else Color.rgb(20, 35, 58)
        val ring = if (night) Color.rgb(10, 10, 12) else Color.WHITE
        val ordered = g.markers.filter { it.first != selected } + g.markers.filter { it.first == selected }
        val h = 30 * density
        for ((name, point) in ordered) {
            val s = toScreen(point)
            val chosen = name == selected
            val fill = if (chosen) colour else idle
            fillPaint.color = ring
            canvas.drawCircle(s.x, s.y, 6.5f * density, fillPaint)
            fillPaint.color = fill
            canvas.drawCircle(s.x, s.y, 4.5f * density, fillPaint)
            val title = if (name.length > 18) name.take(17) + "…" else name
            val w = label.measureText(title) + 22 * density
            val box = RectF(s.x - w / 2, s.y - 10 * density - h, s.x + w / 2, s.y - 10 * density)
            fillPaint.color = ring
            canvas.drawRoundRect(box, h / 2, h / 2, fillPaint)
            val inner = RectF(box).apply { inset(1.5f * density, 1.5f * density) }
            fillPaint.color = fill
            canvas.drawRoundRect(inner, inner.height() / 2, inner.height() / 2, fillPaint)
            // A small stem from the pill to the point.
            path.rewind()
            path.moveTo(s.x - 5 * density, box.bottom - 1.5f * density)
            path.lineTo(s.x, box.bottom + 5 * density)
            path.lineTo(s.x + 5 * density, box.bottom - 1.5f * density)
            path.close()
            canvas.drawPath(path, fillPaint)
            label.color = Color.WHITE
            canvas.drawText(title, box.centerX(), box.centerY() - (label.ascent() + label.descent()) / 2, label)
            pins += name to RectF(box.left, box.top, box.right, s.y + 8 * density)
        }
    }

    private fun drawScale(canvas: Canvas, night: Boolean) {
        val lat = Geography.latitude(cy.coerceIn(0.0, 1.0))
        val metresPerPx = 40_075_016.686 * cos(lat * PI / 180) / scale
        if (!metresPerPx.isFinite() || metresPerPx <= 0) return
        val metres = niceStep(metresPerPx * 80 * density)
        val px = (metres / metresPerPx).toFloat()
        val x = 12 * density; val y = height - 12 * density
        val text = if (metres >= 1000) "${trim(metres / 1000)} km" else "${trim(metres)} m"
        val ink = Palette.role("-exact-secondary-label", night)
        grid.color = ink; grid.strokeWidth = 2 * density
        canvas.drawLine(x, y, x + px, y, grid)
        canvas.drawLine(x, y - 4 * density, x, y, grid)
        canvas.drawLine(x + px, y - 4 * density, x + px, y, grid)
        grid.strokeWidth = density
        small.color = ink; small.textAlign = Paint.Align.LEFT
        canvas.drawText(text, x, y - 6 * density, small)
    }

    private fun trim(v: Double) = if (v == floor(v)) v.toLong().toString() else String.format(java.util.Locale.ROOT, "%.1f", v)

    private fun drawAttribution(canvas: Canvas, night: Boolean) {
        val text = "© OpenStreetMap contributors"
        small.textAlign = Paint.Align.RIGHT
        val w = small.measureText(text)
        val pad = 6 * density
        val right = width - 8 * density; val bottom = height - 8 * density
        val box = RectF(right - w - 2 * pad, bottom - small.textSize - 2 * pad + 2 * density, right, bottom)
        fillPaint.color = if (night) Color.argb(180, 0, 0, 0) else Color.argb(200, 255, 255, 255)
        canvas.drawRoundRect(box, 6 * density, 6 * density, fillPaint)
        small.color = Palette.role("-exact-secondary-label", night)
        canvas.drawText(text, right - pad, bottom - pad, small)
    }

    fun destroy() {
        streets.destroy()
        camera?.cancel()
        scroller.forceFinished(true)
        geo = null
        pins.clear()
    }

    override fun getAccessibilityNodeProvider() = if (geo != null) targets.provider else null

    override fun dispatchHoverEvent(event: MotionEvent): Boolean = targets.hover(event) || super.dispatchHoverEvent(event)
}
