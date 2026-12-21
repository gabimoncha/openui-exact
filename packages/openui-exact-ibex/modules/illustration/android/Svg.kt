package exact.local.illustration

import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Path
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

// Parsers shared by the drawing and the route map: paints (colour roles and CSS
// colours), SVG path data, points lists, transform lists and CSS lengths. Each
// one refuses malformed input by returning null or an empty value, never throws.

internal const val MAX_DATA_LEN = 65_536
internal const val MAX_TRANSFORM_LEN = 4_096

internal fun finite(value: Double, fallback: Double = 0.0) = if (value.isFinite()) value else fallback

/** Host colour roles, as the Contract hosts resolve `-exact-*` paints. */
internal object Palette {
    private fun pick(dark: Boolean, light: Int, night: Int) = if (dark) night else light

    fun role(name: String, dark: Boolean): Int = when (name) {
        "-exact-label" -> pick(dark, Color.BLACK, Color.WHITE)
        "-exact-secondary-label" -> pick(dark, Color.argb(153, 60, 60, 67), Color.argb(153, 235, 235, 245))
        "-exact-tertiary-label" -> pick(dark, Color.argb(77, 60, 60, 67), Color.argb(77, 235, 235, 245))
        "-exact-background" -> pick(dark, Color.WHITE, Color.BLACK)
        "-exact-secondary-background" -> pick(dark, Color.rgb(242, 242, 247), Color.rgb(28, 28, 30))
        "-exact-separator" -> pick(dark, Color.argb(74, 60, 60, 67), Color.argb(153, 84, 84, 88))
        "-exact-system-blue" -> pick(dark, Color.rgb(0, 122, 255), Color.rgb(10, 132, 255))
        "-exact-system-green" -> pick(dark, Color.rgb(52, 199, 89), Color.rgb(48, 209, 88))
        "-exact-system-orange" -> pick(dark, Color.rgb(255, 149, 0), Color.rgb(255, 159, 10))
        "-exact-system-red" -> pick(dark, Color.rgb(255, 59, 48), Color.rgb(255, 69, 58))
        "-exact-system-purple" -> pick(dark, Color.rgb(175, 82, 222), Color.rgb(191, 90, 242))
        "-exact-system-pink" -> pick(dark, Color.rgb(255, 45, 85), Color.rgb(255, 55, 95))
        "-exact-system-indigo" -> pick(dark, Color.rgb(88, 86, 214), Color.rgb(94, 92, 230))
        "-exact-system-teal" -> pick(dark, Color.rgb(48, 176, 199), Color.rgb(64, 200, 224))
        "-exact-system-yellow" -> pick(dark, Color.rgb(255, 204, 0), Color.rgb(255, 214, 10))
        else -> pick(dark, Color.BLACK, Color.WHITE)
    }

    private val cache = HashMap<String, Int?>()
    private val cacheDark = HashMap<String, Int?>()

    /** The ARGB colour of a paint, or null for none or an unreadable paint. */
    fun resolve(value: String, dark: Boolean): Int? {
        val memo = if (dark) cacheDark else cache
        if (memo.containsKey(value)) return memo[value]
        val colour = parse(value.trim(), dark)
        if (memo.size > 512) memo.clear()
        memo[value] = colour
        return colour
    }

    private fun parse(word: String, dark: Boolean): Int? {
        val key = word.lowercase()
        if (key.isEmpty() || key == "none" || key == "transparent") return null
        if (key.startsWith("-exact-")) return role(key, dark)
        if (key == "currentcolor") return role("-exact-label", dark)
        if (key.startsWith("#")) return hex(key.substring(1))
        val open = key.indexOf('(')
        if (open > 0 && key.endsWith(")")) return function(key.substring(0, open), key.substring(open + 1, key.length - 1))
        return NAMED[key]?.let { Color.rgb((it shr 16) and 255, (it shr 8) and 255, it and 255) }
    }

    private fun hex(h: String): Int? {
        if (h.any { Character.digit(it, 16) < 0 }) return null
        val d = h.map { Character.digit(it, 16) }
        return when (h.length) {
            3 -> Color.rgb(d[0] * 17, d[1] * 17, d[2] * 17)
            4 -> Color.argb(d[3] * 17, d[0] * 17, d[1] * 17, d[2] * 17)
            6 -> Color.rgb(d[0] * 16 + d[1], d[2] * 16 + d[3], d[4] * 16 + d[5])
            8 -> Color.argb(d[6] * 16 + d[7], d[0] * 16 + d[1], d[2] * 16 + d[3], d[4] * 16 + d[5])
            else -> null
        }
    }

    private class Arg(val value: Double, val percent: Boolean, val unit: String)

    private fun args(body: String): Pair<List<Arg>, Arg?>? {
        val slash = body.split('/')
        if (slash.size > 2) return null
        fun parseArg(s: String): Arg? {
            val m = Regex("^([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?)(%|deg|rad|turn|grad)?$").find(s) ?: return null
            val v = m.groupValues[1].toDoubleOrNull() ?: return null
            if (!v.isFinite()) return null
            val unit = m.groupValues[2]
            return Arg(v, unit == "%", unit)
        }
        val main = slash[0].split(Regex("[\\s,]+")).filter { it.isNotEmpty() }.map { parseArg(it) ?: return null }
        val alpha = if (slash.size == 2) parseArg(slash[1].trim()) ?: return null else null
        return main to alpha
    }

    private fun alphaOf(a: Arg?): Int = if (a == null) 255 else
        ((if (a.percent) a.value / 100 else a.value).coerceIn(0.0, 1.0) * 255).roundToInt()

    private fun hue(a: Arg): Double = when (a.unit) {
        "rad" -> a.value * 180 / PI
        "turn" -> a.value * 360
        "grad" -> a.value * 0.9
        else -> a.value
    }

    private fun channel(v: Double) = (v.coerceIn(0.0, 1.0) * 255).roundToInt()

    private fun linearToSrgb(c: Double): Double = if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055

    private fun function(name: String, body: String): Int? {
        val (main, slashAlpha) = args(body) ?: return null
        val alpha = slashAlpha ?: main.getOrNull(3)
        if (main.size != 3 && main.size != 4) return null
        val a = alphaOf(alpha)
        return when (name) {
            "rgb", "rgba" -> {
                val c = main.take(3).map { if (it.percent) it.value / 100 else it.value / 255 }
                Color.argb(a, channel(c[0]), channel(c[1]), channel(c[2]))
            }
            "hsl", "hsla" -> {
                val h = ((hue(main[0]) % 360) + 360) % 360
                val s = (main[1].value / 100).coerceIn(0.0, 1.0)
                val l = (main[2].value / 100).coerceIn(0.0, 1.0)
                fun f(n: Double): Double {
                    val k = (n + h / 30) % 12
                    return l - s * minOf(l, 1 - l) * maxOf(-1.0, minOf(k - 3, 9 - k, 1.0))
                }
                Color.argb(a, channel(f(0.0)), channel(f(8.0)), channel(f(4.0)))
            }
            "hwb" -> {
                val h = ((hue(main[0]) % 360) + 360) % 360
                var w = (main[1].value / 100).coerceIn(0.0, 1.0)
                var b = (main[2].value / 100).coerceIn(0.0, 1.0)
                if (w + b >= 1) { val g = w / (w + b); return Color.argb(a, channel(g), channel(g), channel(g)) }
                fun f(n: Double): Double {
                    val k = (n + h / 30) % 12
                    val base = 0.5 - 0.5 * maxOf(-1.0, minOf(k - 3, 9 - k, 1.0))
                    return base * (1 - w - b) + w
                }
                Color.argb(a, channel(f(0.0)), channel(f(8.0)), channel(f(4.0)))
            }
            "oklab", "oklch" -> {
                val l = if (main[0].percent) main[0].value / 100 else main[0].value
                val (aa, bb) = if (name == "oklab") {
                    (if (main[1].percent) main[1].value * 0.004 else main[1].value) to
                        (if (main[2].percent) main[2].value * 0.004 else main[2].value)
                } else {
                    val c = if (main[1].percent) main[1].value * 0.004 else main[1].value
                    val h = hue(main[2]) * PI / 180
                    c * cos(h) to c * sin(h)
                }
                val l1 = (l + 0.3963377774 * aa + 0.2158037573 * bb).pow(3)
                val m1 = (l - 0.1055613458 * aa - 0.0638541728 * bb).pow(3)
                val s1 = (l - 0.0894841775 * aa - 1.2914855480 * bb).pow(3)
                val r = 4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1
                val g = -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1
                val b = -0.0041960863 * l1 - 0.7034186147 * m1 + 1.7076147010 * s1
                Color.argb(a, channel(linearToSrgb(r)), channel(linearToSrgb(g)), channel(linearToSrgb(b)))
            }
            "lab", "lch" -> {
                val l = main[0].value
                val (aa, bb) = if (name == "lab") {
                    (if (main[1].percent) main[1].value * 1.25 else main[1].value) to
                        (if (main[2].percent) main[2].value * 1.25 else main[2].value)
                } else {
                    val c = if (main[1].percent) main[1].value * 1.5 else main[1].value
                    val h = hue(main[2]) * PI / 180
                    c * cos(h) to c * sin(h)
                }
                // CIE Lab (D50) to XYZ, Bradford-adapted to D65, then linear sRGB.
                val fy = (l + 16) / 116
                val fx = fy + aa / 500
                val fz = fy - bb / 200
                fun inv(t: Double) = if (t > 6.0 / 29) t * t * t else 3 * (6.0 / 29).pow(2) * (t - 4.0 / 29)
                val x50 = 0.96422 * inv(fx)
                val y50 = 1.0 * inv(fy)
                val z50 = 0.82521 * inv(fz)
                val x = 0.9554734527 * x50 - 0.0230985368 * y50 + 0.0632593086 * z50
                val y = -0.0283697093 * x50 + 1.0099954580 * y50 + 0.0210413990 * z50
                val z = 0.0123140016 * x50 - 0.0205076964 * y50 + 1.3303659366 * z50
                val r = 3.2409699419 * x - 1.5373831776 * y - 0.4986107603 * z
                val g = -0.9692436363 * x + 1.8759675015 * y + 0.0415550574 * z
                val b = 0.0556300797 * x - 0.2039769589 * y + 1.0569715142 * z
                Color.argb(a, channel(linearToSrgb(r)), channel(linearToSrgb(g)), channel(linearToSrgb(b)))
            }
            else -> null
        }
    }

    private val NAMED: Map<String, Int> = run {
        val table = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc " +
            "bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a " +
            "burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed " +
            "cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b " +
            "darkgray a9a9a9 darkgrey a9a9a9 darkgreen 006400 darkkhaki bdb76b darkmagenta 8b008b " +
            "darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a " +
            "darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f " +
            "darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 " +
            "dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 " +
            "fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 " +
            "grey 808080 green 008000 greenyellow adff2f honeydew f0fff0 hotpink ff69b4 indianred cd5c5c " +
            "indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 " +
            "lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff " +
            "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgrey d3d3d3 lightgreen 90ee90 " +
            "lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa " +
            "lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 " +
            "lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 " +
            "mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db " +
            "mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a " +
            "mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa " +
            "mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 " +
            "olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa " +
            "palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 " +
            "peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 " +
            "red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 " +
            "sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb " +
            "slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f " +
            "steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 " +
            "violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32"
        val words = table.split(' ')
        HashMap<String, Int>(words.size).apply {
            for (i in words.indices step 2) put(words[i], words[i + 1].toInt(16))
        }
    }
}

/** Numbers of a points list or path data, refusing non-finite values. */
private val NUMBER = Regex("[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?")

internal fun pointsOf(raw: String): FloatArray? {
    if (raw.isEmpty() || raw.length > MAX_DATA_LEN) return null
    val nums = NUMBER.findAll(raw).map { it.value.toFloat() }.toList()
    if (nums.size < 4 || nums.size % 2 != 0 || nums.any { !it.isFinite() }) return null
    return nums.toFloatArray()
}

internal fun polyPath(pts: FloatArray, close: Boolean): Path = Path().apply {
    moveTo(pts[0], pts[1])
    for (i in 2 until pts.size step 2) lineTo(pts[i], pts[i + 1])
    if (close) close()
}

/** An SVG transform list as a matrix; a malformed function is skipped, as the adapter does. */
internal fun transformOf(raw: String): Matrix? {
    if (raw.isBlank() || raw.length > MAX_TRANSFORM_LEN) return null
    val m = Matrix()
    var any = false
    for (fn in Regex("(\\w+)\\s*\\(([^)]*)\\)").findAll(raw)) {
        val a = fn.groupValues[2].trim().split(Regex("[\\s,]+")).filter { it.isNotEmpty() }.map { it.toFloatOrNull() ?: Float.NaN }
        if (a.any { !it.isFinite() }) continue
        when (fn.groupValues[1]) {
            "translate" -> when (a.size) { 1 -> m.preTranslate(a[0], 0f); 2 -> m.preTranslate(a[0], a[1]); else -> continue }
            "scale" -> when (a.size) { 1 -> m.preScale(a[0], a[0]); 2 -> m.preScale(a[0], a[1]); else -> continue }
            "rotate" -> when (a.size) { 1 -> m.preRotate(a[0]); 3 -> m.preRotate(a[0], a[1], a[2]); else -> continue }
            "skewX" -> if (a.size == 1) m.preSkew(tan(Math.toRadians(a[0].toDouble())).toFloat(), 0f) else continue
            "skewY" -> if (a.size == 1) m.preSkew(0f, tan(Math.toRadians(a[0].toDouble())).toFloat()) else continue
            "matrix" -> if (a.size == 6) {
                m.preConcat(Matrix().apply { setValues(floatArrayOf(a[0], a[2], a[4], a[1], a[3], a[5], 0f, 0f, 1f)) })
            } else continue
            else -> continue
        }
        any = true
    }
    return if (any) m else null
}

/** SVG path data as an Android path. Drawing stops at the first malformed command, like a browser. */
internal fun pathOf(d: String): Path? {
    if (d.isBlank() || d.length > MAX_DATA_LEN) return null
    val tokens = Regex("[a-zA-Z]|[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?").findAll(d).map { it.value }.toMutableList()
    val path = Path()
    var i = 0
    var cmd = ' '
    var x = 0f; var y = 0f; var sx = 0f; var sy = 0f
    var cx = 0f; var cy = 0f // the last control point, for S and T
    var prev = ' '
    var started = false
    fun more() = i < tokens.size && !tokens[i][0].isLetter()
    fun num(): Float? {
        if (!more()) return null
        return tokens[i++].toFloatOrNull()?.takeIf { it.isFinite() }
    }
    fun nums(n: Int): FloatArray? {
        val out = FloatArray(n)
        for (k in 0 until n) out[k] = num() ?: return null
        return out
    }
    // Arc flags may be packed with what follows ("a5 5 0 1010 10"): peel one digit off the token.
    fun flag(): Boolean? {
        if (i >= tokens.size) return null
        val t = tokens[i]
        if (t.isEmpty() || (t[0] != '0' && t[0] != '1')) return null
        if (t.length == 1) i++ else tokens[i] = t.substring(1)
        return t[0] == '1'
    }
    while (i < tokens.size) {
        val t = tokens[i]
        if (t[0].isLetter()) { cmd = t[0]; i++ } else if (cmd == ' ') return if (started) path else null
        val rel = cmd.isLowerCase()
        val ox = if (rel) x else 0f
        val oy = if (rel) y else 0f
        val upper = cmd.uppercaseChar()
        if (upper == 'M') {
            val a = nums(2) ?: break
            x = ox + a[0]; y = oy + a[1]; sx = x; sy = y
            path.moveTo(x, y); started = true
            cmd = if (rel) 'l' else 'L'
            prev = 'M'; cx = x; cy = y
            continue
        }
        if (!started) return null
        if (upper == 'Z') {
            path.close(); x = sx; y = sy; prev = 'Z'; cx = x; cy = y
            if (more()) break
            continue
        }
        when (upper) {
            'L' -> { val a = nums(2) ?: break; x = ox + a[0]; y = oy + a[1]; path.lineTo(x, y); cx = x; cy = y }
            'H' -> { val a = nums(1) ?: break; x = ox + a[0]; path.lineTo(x, y); cx = x; cy = y }
            'V' -> { val a = nums(1) ?: break; y = oy + a[0]; path.lineTo(x, y); cx = x; cy = y }
            'C' -> {
                val a = nums(6) ?: break
                val x2 = ox + a[2]; val y2 = oy + a[3]
                path.cubicTo(ox + a[0], oy + a[1], x2, y2, ox + a[4], oy + a[5])
                x = ox + a[4]; y = oy + a[5]; cx = x2; cy = y2
            }
            'S' -> {
                val a = nums(4) ?: break
                val smooth = prev == 'C' || prev == 'S'
                val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                val x2 = ox + a[0]; val y2 = oy + a[1]
                path.cubicTo(x1, y1, x2, y2, ox + a[2], oy + a[3])
                x = ox + a[2]; y = oy + a[3]; cx = x2; cy = y2
            }
            'Q' -> {
                val a = nums(4) ?: break
                val x1 = ox + a[0]; val y1 = oy + a[1]
                path.quadTo(x1, y1, ox + a[2], oy + a[3])
                x = ox + a[2]; y = oy + a[3]; cx = x1; cy = y1
            }
            'T' -> {
                val a = nums(2) ?: break
                val smooth = prev == 'Q' || prev == 'T'
                val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                path.quadTo(x1, y1, ox + a[0], oy + a[1])
                x = ox + a[0]; y = oy + a[1]; cx = x1; cy = y1
            }
            'A' -> {
                val r = nums(3) ?: break
                val large = flag() ?: break
                val sweep = flag() ?: break
                val e = nums(2) ?: break
                val ex = ox + e[0]; val ey = oy + e[1]
                arcTo(path, x, y, r[0], r[1], r[2], large, sweep, ex, ey)
                x = ex; y = ey; cx = x; cy = y
            }
            else -> break
        }
        prev = upper
    }
    return if (started) path else null
}

/** An SVG endpoint arc as cubic Béziers (SVG 1.1, F.6). */
private fun arcTo(path: Path, x1: Float, y1: Float, rxIn: Float, ryIn: Float, angle: Float, large: Boolean, sweep: Boolean, x2: Float, y2: Float) {
    if (x1 == x2 && y1 == y2) return
    var rx = abs(rxIn.toDouble()); var ry = abs(ryIn.toDouble())
    if (rx == 0.0 || ry == 0.0) { path.lineTo(x2, y2); return }
    val phi = Math.toRadians(angle.toDouble())
    val cosP = cos(phi); val sinP = sin(phi)
    val dx = (x1 - x2) / 2.0; val dy = (y1 - y2) / 2.0
    val x1p = cosP * dx + sinP * dy
    val y1p = -sinP * dx + cosP * dy
    val lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
    if (lambda > 1) { val s = sqrt(lambda); rx *= s; ry *= s }
    val num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    val den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    var coef = if (den == 0.0) 0.0 else sqrt(maxOf(0.0, num / den))
    if (large == sweep) coef = -coef
    val cxp = coef * rx * y1p / ry
    val cyp = -coef * ry * x1p / rx
    val cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2.0
    val cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2.0
    fun ang(ux: Double, uy: Double, vx: Double, vy: Double): Double = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    val theta1 = ang(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    var delta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if (!sweep && delta > 0) delta -= 2 * PI
    if (sweep && delta < 0) delta += 2 * PI
    val segments = ceil(abs(delta) / (PI / 2)).toInt().coerceIn(1, 16)
    val step = delta / segments
    val t = 4.0 / 3.0 * tan(step / 4)
    var a = theta1
    for (s in 0 until segments) {
        val cosA = cos(a); val sinA = sin(a)
        val cosB = cos(a + step); val sinB = sin(a + step)
        val e1x = cosA - t * sinA; val e1y = sinA + t * cosA
        val e2x = cosB + t * sinB; val e2y = sinB - t * cosB
        fun px(u: Double, v: Double) = (cx + rx * cosP * u - ry * sinP * v).toFloat()
        fun py(u: Double, v: Double) = (cy + rx * sinP * u + ry * cosP * v).toFloat()
        path.cubicTo(px(e1x, e1y), py(e1x, e1y), px(e2x, e2y), py(e2x, e2y), px(cosB, sinB), py(cosB, sinB))
        a += step
    }
}

/** A CSS length in dp, or null for "", "auto" or a percentage. */
internal fun cssLength(raw: String): Float? {
    val m = Regex("^\\s*([+-]?(?:\\d+\\.?\\d*|\\.\\d+))\\s*(px|rem|em|pt)?\\s*$").find(raw) ?: return null
    val v = m.groupValues[1].toFloatOrNull()?.takeIf { it.isFinite() && it > 0 } ?: return null
    return when (m.groupValues[2]) { "rem", "em" -> v * 16; "pt" -> v * 4 / 3; else -> v }
}

/** Ease-out cubic, the curve of the web host's `ease-out` transitions, near enough. */
internal fun easeOut(t: Float): Float = 1 - (1 - t.coerceIn(0f, 1f)).let { it * it * it }

internal fun lerpMatrix(from: Matrix, to: Matrix, t: Float, out: Matrix) {
    val a = FloatArray(9); val b = FloatArray(9)
    from.getValues(a); to.getValues(b)
    for (k in 0 until 9) a[k] += (b[k] - a[k]) * t
    out.setValues(a)
}
