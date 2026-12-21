package exact.local.illustration

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Region
import android.graphics.Typeface
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

// `openui-drawing`: the vector drawing of one Svg, Motion or InteractiveSvg,
// from `JSON.stringify(SvgProps)` (packages/openui-exact/src/schema.ts).
// Layers hold groups (`SvgProps.groups[start, start+count)`), groups hold shapes
// (`SvgProps.shapes[start, start+count)`), as DefaultSvg.contract draws them.
// A layer with a non-empty `parts[i]` label is tappable and emits `picked`.

private const val MAX_SHAPES = 4_096
private const val MAX_GROUPS = 4_096
private const val MAX_LAYERS = 512
private const val MAX_TEXT = 1_000
private const val TRANSITION_MS = 240L

internal enum class Kind { CIRCLE, ELLIPSE, RECT, LINE, PATH, POLYLINE, POLYGON, TEXT }

internal class Shape(
    val id: String,
    val kind: Kind,
    val path: Path?,
    val fill: String,
    val stroke: String,
    val strokeWidth: Float,
    val opacity: Float,
    val matrix: Matrix?,
    val text: String,
    val x: Float,
    val y: Float,
    val size: Float,
    val weight: Int,
    val anchor: Paint.Align,
) {
    val open = kind == Kind.LINE || kind == Kind.POLYLINE || (kind == Kind.PATH)
}

internal class Group(val id: String, val opacity: Float, val matrix: Matrix?, val shapes: List<Shape>)

internal class Layer(val id: String, val opacity: Float, val matrix: Matrix?, val groups: List<Group>)

internal class Track(val effect: String, val durationMs: Long, val offsetMs: Long)

internal class Drawing(
    val box: RectF,
    val layers: List<Layer>,
    val parts: List<String>,
    val pointLabels: List<String>,
    val active: Set<String>,
    val tracks: List<Track?>,
    val playing: Boolean,
    val originX: Float,
    val originY: Float,
    val cssWidth: Float?,
    val cssHeight: Float?,
) {
    companion object {
        private fun JSONObject.num(key: String) = finite(optDouble(key, 0.0)).toFloat()
        private fun JSONObject.str(key: String, max: Int = MAX_DATA_LEN) = optString(key, "").let { if (it.length > max) "" else it }
        private fun unit(v: Float) = v.coerceIn(0f, 1f)

        private fun strings(a: JSONArray?, limit: Int): List<String> {
            if (a == null) return emptyList()
            return List(min(a.length(), limit)) { a.optString(it, "").take(256) }
        }

        private fun shape(o: JSONObject): Shape? {
            val kind = when (o.optString("kind")) {
                "circle" -> Kind.CIRCLE; "ellipse" -> Kind.ELLIPSE; "rect" -> Kind.RECT; "line" -> Kind.LINE
                "path" -> Kind.PATH; "polyline" -> Kind.POLYLINE; "polygon" -> Kind.POLYGON; "text" -> Kind.TEXT
                else -> return null
            }
            val x = o.num("x"); val y = o.num("y")
            val path: Path? = when (kind) {
                Kind.CIRCLE -> o.num("r").takeIf { it > 0 }?.let { r -> Path().apply { addCircle(x, y, r, Path.Direction.CW) } }
                Kind.ELLIPSE -> {
                    val rx = o.num("rx"); val ry = o.num("ry")
                    if (rx > 0 && ry > 0) Path().apply { addOval(RectF(x - rx, y - ry, x + rx, y + ry), Path.Direction.CW) } else null
                }
                Kind.RECT -> {
                    val w = o.num("width"); val h = o.num("height")
                    if (w <= 0 || h <= 0) null else {
                        val rx = min(max(0f, o.num("rx")), w / 2)
                        val ry = min(if (o.num("ry") > 0) o.num("ry") else rx, h / 2)
                        Path().apply { addRoundRect(RectF(x, y, x + w, y + h), rx, ry, Path.Direction.CW) }
                    }
                }
                Kind.LINE -> Path().apply { moveTo(x, y); lineTo(o.num("x2"), o.num("y2")) }
                Kind.PATH -> pathOf(o.str("d"))
                Kind.POLYLINE -> pointsOf(o.str("points"))?.let { polyPath(it, false) }
                Kind.POLYGON -> pointsOf(o.str("points"))?.let { polyPath(it, true) }
                Kind.TEXT -> null
            }
            val text = if (kind == Kind.TEXT) o.str("text", MAX_TEXT) else ""
            if (kind != Kind.TEXT && path == null) return null
            if (kind == Kind.TEXT && text.isEmpty()) return null
            return Shape(
                id = o.optString("id"),
                kind = kind,
                path = path,
                fill = o.str("fill", 256),
                stroke = o.str("stroke", 256),
                strokeWidth = o.num("strokeWidth").coerceIn(0f, 10_000f),
                opacity = unit(if (o.has("opacity")) o.num("opacity") else 1f),
                matrix = transformOf(o.str("transform", MAX_TRANSFORM_LEN)),
                text = text,
                x = x,
                y = y,
                size = o.num("size").let { if (it > 0) min(it, 10_000f) else 12f },
                weight = when (o.optString("weight")) { "semibold" -> 600; "medium" -> 500; "bold" -> 700; else -> 400 },
                anchor = when (o.optString("anchor")) { "middle" -> Paint.Align.CENTER; "end" -> Paint.Align.RIGHT; else -> Paint.Align.LEFT },
            )
        }

        /** The validated drawing, or null when the payload is not a drawing. */
        fun parse(payload: String): Drawing? {
            if (payload.isBlank()) return null
            val root = try { JSONObject(payload) } catch (_: Exception) { return null }
            val vb = root.optString("viewBox").trim().split(Regex("[\\s,]+")).mapNotNull { it.toFloatOrNull() }
            val box = if (vb.size == 4 && vb.all { it.isFinite() } && vb[2] > 0 && vb[3] > 0) RectF(vb[0], vb[1], vb[0] + vb[2], vb[1] + vb[3])
            else {
                val w = root.num("width"); val h = root.num("height")
                if (w > 0 && h > 0) RectF(0f, 0f, w, h) else return null
            }
            val rawShapes = root.optJSONArray("shapes") ?: JSONArray()
            val shapes = List(min(rawShapes.length(), MAX_SHAPES)) { i -> rawShapes.optJSONObject(i)?.let { shape(it) } }
            fun groupsOf(a: JSONArray?, limit: Int) = if (a == null) emptyList() else List(min(a.length(), limit)) { a.optJSONObject(it) }
            val rawGroups = groupsOf(root.optJSONArray("groups"), MAX_GROUPS)
            val rawLayers = groupsOf(root.optJSONArray("layers"), MAX_LAYERS)
            fun range(o: JSONObject, size: Int): IntRange? {
                val start = o.optInt("start", -1); val count = o.optInt("count", -1)
                if (start < 0 || count < 0 || start.toLong() + count > size) return null
                return start until start + count
            }
            val groups = rawGroups.map { g ->
                if (g == null) return@map null
                val r = range(g, shapes.size) ?: return@map null
                Group(g.optString("id"), unit(if (g.has("opacity")) g.num("opacity") else 1f), transformOf(g.str("transform", MAX_TRANSFORM_LEN)), r.mapNotNull { shapes[it] })
            }
            val layers = rawLayers.map { l ->
                val r = l?.let { range(it, groups.size) }
                if (l == null || r == null) Layer("", 0f, null, emptyList())
                else Layer(l.optString("id"), unit(if (l.has("opacity")) l.num("opacity") else 1f), transformOf(l.str("transform", MAX_TRANSFORM_LEN)), r.mapNotNull { groups[it] })
            }
            val rawTracks = root.optJSONArray("tracks")
            val tracks = List(layers.size) { i ->
                val t = rawTracks?.optJSONObject(i) ?: return@List null
                val effect = t.optString("effect")
                val duration = finite(t.optDouble("durationMs", 0.0)).toLong()
                if ((effect != "orbit" && effect != "pulse") || duration < 100) null
                else Track(effect, duration.coerceAtMost(600_000), finite(t.optDouble("offsetMs", 0.0)).toLong().coerceIn(0, duration))
            }
            val origin = Regex("[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?").findAll(root.optString("origin")).mapNotNull { it.value.toFloatOrNull() }.toList()
            return Drawing(
                box = box,
                layers = layers,
                parts = strings(root.optJSONArray("parts"), layers.size),
                pointLabels = strings(root.optJSONArray("pointLabels"), MAX_LAYERS),
                active = strings(root.optJSONArray("active"), 256).filter { it.isNotEmpty() }.toSet(),
                tracks = tracks,
                playing = root.optBoolean("playing", false) && tracks.any { it != null },
                originX = origin.getOrNull(0)?.takeIf { it.isFinite() } ?: box.centerX(),
                originY = origin.getOrNull(1)?.takeIf { it.isFinite() } ?: box.centerY(),
                cssWidth = cssLength(root.optString("cssWidth")),
                cssHeight = cssLength(root.optString("cssHeight")),
            )
        }
    }
}

internal class DrawingView(context: Context, private val picked: (String) -> Unit, private val sized: (Float, Float) -> Unit) : View(context) {
    private val density = resources.displayMetrics.density
    private var drawing: Drawing? = null
    private var previous: Drawing? = null
    private var transitionStart = 0L

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2 * resources.displayMetrics.density }
    private val layerMatrix = Matrix()
    private val faces = HashMap<Int, Typeface>()
    private val viewMatrix = Matrix()
    private val inverse = Matrix()
    private val lerped = Matrix()
    private val bounds = RectF()

    private var clockMs = 0L
    private var lastFrame = 0L
    private var pressed = -1
    private var downX = 0f
    private var downY = 0f
    private var lastSize = 0f to 0f

    private val targets = VirtualTargets(this,
        items = { layerTargets() },
        selected = { drawing?.active?.contains(it) == true },
        activate = { label -> picked(label) },
        describe = { key -> key.toIntOrNull()?.let { drawing?.pointLabels?.getOrNull(it) } ?: key },
    )

    init {
        isFocusable = false
        contentDescription = "Drawing"
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    private val dark: Boolean
        get() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private val motionEnabled: Boolean
        get() = ValueAnimator.areAnimatorsEnabled()

    fun update(payload: String) {
        val next = Drawing.parse(payload)
        val old = drawing
        if (old != null && next != null && motionEnabled) {
            previous = old
            transitionStart = SystemClock.uptimeMillis()
        } else previous = null
        drawing = next
        isClickable = next?.parts?.any { it.isNotEmpty() } == true
        contentDescription = if (next == null) "Drawing unavailable" else "Drawing"
        targets.invalidateTargets()
        requestLayout()
        reportSize()
        invalidate()
        schedule()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val d = drawing
        val aspect = if (d == null) 1.8f else d.box.width() / d.box.height()
        val wMode = MeasureSpec.getMode(widthMeasureSpec); val wSize = MeasureSpec.getSize(widthMeasureSpec)
        val hMode = MeasureSpec.getMode(heightMeasureSpec); val hSize = MeasureSpec.getSize(heightMeasureSpec)
        val wantW = (d?.cssWidth ?: d?.box?.width() ?: 320f) * density
        val w = when (wMode) {
            MeasureSpec.EXACTLY -> wSize
            MeasureSpec.AT_MOST -> if (d?.cssWidth != null) min(wantW.toInt(), wSize) else wSize
            else -> wantW.toInt()
        }
        val wantH = d?.cssHeight?.let { it * density } ?: (w / aspect)
        val h = when (hMode) {
            MeasureSpec.EXACTLY -> hSize
            MeasureSpec.AT_MOST -> min(wantH.toInt(), hSize)
            else -> wantH.toInt()
        }
        setMeasuredDimension(max(w, 1), max(h, 1))
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        reportSize()
        targets.invalidateTargets()
    }

    /** Tell the host the height the drawing wants at its width, as the web `aspect-ratio` does. */
    private fun reportSize() {
        val d = drawing ?: return
        val widthDp = d.cssWidth ?: if (width > 0) width / density else d.box.width()
        val heightDp = d.cssHeight ?: (widthDp * d.box.height() / d.box.width())
        if (widthDp <= 0 || heightDp <= 0 || !widthDp.isFinite() || !heightDp.isFinite()) return
        if (abs(lastSize.first - widthDp) < 0.5f && abs(lastSize.second - heightDp) < 0.5f) return
        lastSize = widthDp to heightDp
        sized(widthDp, heightDp)
    }

    /** xMidYMid meet: the viewBox scaled into the view and centred. */
    private fun fit(d: Drawing) {
        val s = min(width / d.box.width(), height / d.box.height())
        viewMatrix.reset()
        viewMatrix.setTranslate(-d.box.left, -d.box.top)
        viewMatrix.postScale(s, s)
        viewMatrix.postTranslate((width - d.box.width() * s) / 2, (height - d.box.height() * s) / 2)
    }

    private fun transitionT(): Float {
        if (previous == null) return 1f
        val t = (SystemClock.uptimeMillis() - transitionStart).toFloat() / TRANSITION_MS
        if (t >= 1f) { previous = null; return 1f }
        return easeOut(t)
    }

    /** The layer's matrix and opacity this frame: its transition, then its track. */
    private fun layerState(d: Drawing, index: Int, t: Float, out: Matrix): Float {
        val layer = d.layers[index]
        var opacity = layer.opacity
        out.reset()
        val track = d.tracks.getOrNull(index)
        if (track != null) {
            val phase = ((clockMs + track.offsetMs) % track.durationMs).toFloat() / track.durationMs
            if (track.effect == "orbit") out.preRotate(phase * 360f, d.originX, d.originY)
            else opacity *= 1f - 0.85f * (if (phase < 0.5f) phase * 2 else 2 - phase * 2)
        }
        val before = if (t < 1f) previous?.layers?.getOrNull(index)?.takeIf { it.id == layer.id } else null
        if (before != null) {
            opacity = before.opacity + (opacity - before.opacity) * t
            lerpMatrix(before.matrix ?: IDENTITY, layer.matrix ?: IDENTITY, t, lerped)
            out.preConcat(lerped)
        } else layer.matrix?.let { out.preConcat(it) }
        if (index == pressed) opacity *= 0.6f
        return opacity
    }

    override fun onDraw(canvas: Canvas) {
        val d = drawing ?: return
        if (width == 0 || height == 0) return
        fit(d)
        val t = transitionT()
        val night = dark
        canvas.save()
        canvas.clipRect(0f, 0f, width.toFloat(), height.toFloat())
        canvas.concat(viewMatrix)
        val m = layerMatrix
        for (i in d.layers.indices) {
            val layer = d.layers[i]
            if (layer.groups.isEmpty()) continue
            val opacity = layerState(d, i, t, m)
            if (opacity <= 0f) continue
            val layerSave = if (opacity < 1f) canvas.saveLayerAlpha(null, (opacity * 255).toInt()) else canvas.save()
            canvas.concat(m)
            for (g in layer.groups) {
                if (g.opacity <= 0f) continue
                val gs = if (g.opacity < 1f) canvas.saveLayerAlpha(null, (g.opacity * 255).toInt()) else canvas.save()
                g.matrix?.let { canvas.concat(it) }
                for (s in g.shapes) drawShape(canvas, s, night)
                canvas.restoreToCount(gs)
            }
            canvas.restoreToCount(layerSave)
        }
        canvas.restore()
        targets.focusedBox()?.let { box ->
            ring.color = Palette.role("-exact-system-blue", night)
            canvas.drawRoundRect(RectF(box).apply { inset(-3 * density, -3 * density) }, 8 * density, 8 * density, ring)
        }
        if (previous != null || animating(d)) schedule()
    }

    private fun drawShape(canvas: Canvas, s: Shape, night: Boolean) {
        if (s.opacity <= 0f) return
        val fillColour = if (s.kind == Kind.LINE) null else Palette.resolve(s.fill, night)
        val strokeColour = if (s.strokeWidth > 0f) Palette.resolve(s.stroke, night) else null
        if (fillColour == null && strokeColour == null) return
        val both = fillColour != null && strokeColour != null
        // SVG composites an element's fill and stroke before its opacity.
        val save = if (both && s.opacity < 1f) canvas.saveLayerAlpha(null, (s.opacity * 255).toInt()) else canvas.save()
        val alpha = if (both) 1f else s.opacity
        s.matrix?.let { canvas.concat(it) }
        if (s.kind == Kind.TEXT) {
            text.textAlign = s.anchor
            text.textSize = s.size
            text.typeface = faces.getOrPut(s.weight) { Typeface.create(Typeface.DEFAULT, s.weight, false) }
            if (fillColour != null) {
                text.style = Paint.Style.FILL
                text.color = withAlpha(fillColour, alpha)
                canvas.drawText(s.text, s.x, s.y, text)
            }
            if (strokeColour != null) {
                text.style = Paint.Style.STROKE
                text.strokeWidth = s.strokeWidth
                text.color = withAlpha(strokeColour, alpha)
                canvas.drawText(s.text, s.x, s.y, text)
            }
        } else {
            val path = s.path ?: return canvas.restoreToCount(save)
            if (fillColour != null) {
                fill.color = withAlpha(fillColour, alpha)
                canvas.drawPath(path, fill)
            }
            if (strokeColour != null) {
                stroke.color = withAlpha(strokeColour, alpha)
                stroke.strokeWidth = s.strokeWidth
                val round = s.kind != Kind.RECT && s.kind != Kind.CIRCLE && s.kind != Kind.ELLIPSE
                stroke.strokeCap = if (s.open) Paint.Cap.ROUND else Paint.Cap.BUTT
                stroke.strokeJoin = if (round) Paint.Join.ROUND else Paint.Join.MITER
                canvas.drawPath(path, stroke)
            }
        }
        canvas.restoreToCount(save)
    }

    private fun withAlpha(colour: Int, alpha: Float): Int {
        if (alpha >= 1f) return colour
        val a = ((colour ushr 24) * alpha).toInt().coerceIn(0, 255)
        return (colour and 0x00ffffff) or (a shl 24)
    }

    // Animation: one frame callback while a track plays and the view is shown.

    private fun animating(d: Drawing) = d.playing && motionEnabled && isAttachedToWindow && isShown

    private var scheduled = false
    private val frame = Runnable {
        scheduled = false
        val now = SystemClock.uptimeMillis()
        val d = drawing
        if (d != null && animating(d)) clockMs += if (lastFrame == 0L) 0 else min(now - lastFrame, 100L)
        lastFrame = now
        invalidate()
    }

    private fun schedule() {
        val d = drawing ?: return
        if (scheduled || !(animating(d) || previous != null)) { if (!animating(d)) lastFrame = 0L; return }
        scheduled = true
        postOnAnimation(frame)
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); lastFrame = 0L; schedule() }

    override fun onDetachedFromWindow() {
        removeCallbacks(frame)
        scheduled = false
        lastFrame = 0L
        super.onDetachedFromWindow()
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        lastFrame = 0L
        if (isVisible) schedule()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        invalidate()
    }

    // Hit testing: the topmost labelled layer whose painted area holds the touch,
    // else the nearest within a 12dp slop, so thin strokes stay reachable.

    private fun shapeArea(s: Shape, into: Path): Boolean {
        into.reset()
        if (s.kind == Kind.TEXT) {
            text.textSize = s.size
            text.textAlign = s.anchor
            text.typeface = faces.getOrPut(s.weight) { Typeface.create(Typeface.DEFAULT, s.weight, false) }
            val w = text.measureText(s.text)
            val left = when (s.anchor) { Paint.Align.CENTER -> s.x - w / 2; Paint.Align.RIGHT -> s.x - w; else -> s.x }
            into.addRect(left, s.y + text.ascent(), left + w, s.y + text.descent(), Path.Direction.CW)
        } else {
            val path = s.path ?: return false
            val filled = s.kind != Kind.LINE && Palette.resolve(s.fill, dark) != null
            if (filled) into.addPath(path)
            if (s.strokeWidth > 0f && Palette.resolve(s.stroke, dark) != null) {
                val out = Path()
                stroke.strokeWidth = s.strokeWidth
                stroke.getFillPath(path, out)
                into.addPath(out)
            }
        }
        s.matrix?.let { into.transform(it) }
        return !into.isEmpty
    }

    /** Each labelled layer's device-space area, in draw order. */
    private fun layerAreas(d: Drawing): List<Triple<Int, String, Path>> {
        if (width == 0 || height == 0) return emptyList()
        fit(d)
        val t = transitionT()
        val out = ArrayList<Triple<Int, String, Path>>()
        val m = Matrix(); val gm = Matrix(); val part = Path()
        for (i in d.layers.indices) {
            val label = d.parts.getOrNull(i) ?: continue
            if (label.isEmpty()) continue
            layerState(d, i, t, m)
            m.postConcat(viewMatrix)
            val area = Path()
            for (g in d.layers[i].groups) {
                gm.set(g.matrix ?: IDENTITY); gm.postConcat(m)
                for (s in g.shapes) if (shapeArea(s, part)) { part.transform(gm); area.addPath(part) }
            }
            if (!area.isEmpty) out += Triple(i, label, area)
        }
        return out
    }

    private fun hit(x: Float, y: Float): Int {
        val d = drawing ?: return -1
        val areas = layerAreas(d)
        val clip = Region(0, 0, width, height)
        val region = Region()
        for ((i, _, area) in areas.asReversed()) {
            region.setPath(area, clip)
            if (region.contains(x.toInt(), y.toInt())) return i
        }
        val slop = 12 * density
        var best = -1; var bestDistance = Float.MAX_VALUE
        for ((i, _, area) in areas.asReversed()) {
            area.computeBounds(bounds, true)
            val dx = max(max(bounds.left - x, 0f), x - bounds.right)
            val dy = max(max(bounds.top - y, 0f), y - bounds.bottom)
            val distance = hypot(dx, dy)
            if (distance <= slop && distance < bestDistance) { best = i; bestDistance = distance }
        }
        return best
    }

    private fun layerTargets(): List<Pair<String, RectF>> {
        val d = drawing ?: return emptyList()
        return layerAreas(d).map { (_, label, area) -> label to RectF().also { area.computeBounds(it, true) } }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val d = drawing ?: return false
        if (d.parts.none { it.isNotEmpty() }) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                pressed = hit(event.x, event.y)
                downX = event.x; downY = event.y
                if (pressed < 0) return false
                invalidate()
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (pressed >= 0 && hypot(event.x - downX, event.y - downY) > 16 * density) { pressed = -1; invalidate() }
                return true
            }
            MotionEvent.ACTION_UP -> {
                val layer = pressed
                pressed = -1
                invalidate()
                if (layer >= 0) {
                    val label = d.parts.getOrNull(layer).orEmpty()
                    if (label.isNotEmpty()) {
                        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        performClick()
                        picked(label)
                    }
                }
                return true
            }
            MotionEvent.ACTION_CANCEL -> { pressed = -1; invalidate(); return true }
        }
        return true
    }

    override fun performClick(): Boolean { super.performClick(); return true }

    override fun getAccessibilityNodeProvider() = if (drawing?.parts?.any { it.isNotEmpty() } == true) targets.provider else null

    override fun dispatchHoverEvent(event: MotionEvent): Boolean = targets.hover(event) || super.dispatchHoverEvent(event)

    fun destroy() {
        removeCallbacks(frame)
        drawing = null
        previous = null
    }

    private companion object {
        val IDENTITY = Matrix()
    }
}
