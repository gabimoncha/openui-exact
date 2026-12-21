package exact.local.illustration

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.util.LruCache
import android.view.View
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.floor
import kotlin.math.roundToInt

// The app chooses the service, never a URL supplied by a reply. Only the
// visible viewport is fetched, once it stops moving. See the OSM tile policy
// https://operations.osmfoundation.org/policies/tiles/
internal class StreetTiles(private val view: View) {
    private val cache = File(view.context.cacheDir, "openui-streets")
    private val client = view.context.packageName + " OpenUI-Exact/0.1 (+https://github.com/gabimoncha/openui-exact)"
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val memory = LruCache<String, Bitmap>(32)
    private val loading = mutableSetOf<String>()
    private val workers = Executors.newFixedThreadPool(2)
    private var visible = emptySet<String>()
    private var retryAfter = 0L
    private val load = Runnable {
        if (workers.isShutdown || !view.isShown || System.currentTimeMillis() < retryAfter) return@Runnable
        for (key in visible) {
            if (memory.get(key) != null || !loading.add(key)) continue
            workers.execute {
                val bitmap = try { read(key) } catch (_: Exception) { null }
                view.post {
                    loading.remove(key)
                    if (bitmap == null) retryAfter = System.currentTimeMillis() + 60_000
                    else if (!workers.isShutdown) {
                        memory.put(key, bitmap)
                        view.invalidate()
                    }
                }
            }
        }
    }

    private fun read(key: String): Bitmap? {
        cache.mkdirs()
        val file = File(cache, key.replace('/', '-'))
        val week = 7L * 24 * 3600 * 1000
        if (file.isFile && System.currentTimeMillis() - file.lastModified() < week) {
            BitmapFactory.decodeFile(file.path)?.let { return it }
        }
        val request = URL("https://tile.openstreetmap.org/$key.png").openConnection() as HttpURLConnection
        request.setRequestProperty("User-Agent", client)
        request.connectTimeout = 4000
        request.readTimeout = 5000
        request.instanceFollowRedirects = false
        if (file.exists()) request.ifModifiedSince = file.lastModified()
        try {
            if (request.responseCode == 304) {
                file.setLastModified(System.currentTimeMillis())
                return BitmapFactory.decodeFile(file.path)
            }
            if (request.responseCode != 200 || request.contentLength > 524288) return null
            val bytes = request.inputStream.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    if (out.size() + n > 524288) return null
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth != 256 || bounds.outHeight != 256) return null
            val tile = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            val temp = File.createTempFile("tile", ".tmp", cache)
            try {
                temp.writeBytes(bytes)
                temp.renameTo(file)
            } finally { temp.delete() }
            val files = cache.listFiles()
            if (files != null && files.size > 512) {
                for (old in files.sortedBy { it.lastModified() }.take(32)) old.delete()
            }
            return tile
        } finally { request.disconnect() }
    }

    fun draw(canvas: Canvas, cx: Double, cy: Double, zoom: Double, scale: Double) {
        val z = zoom.roundToInt().coerceIn(0, 19)
        val count = 1 shl z
        val edge = scale / count
        val left = view.width / 2.0 - cx * scale
        val top = view.height / 2.0 - cy * scale
        val keys = mutableSetOf<String>()
        val x0 = floor(-left / edge).toInt()
        val y0 = floor(-top / edge).toInt()
        val x1 = floor((view.width - left - 0.01) / edge).toInt()
        val y1 = floor((view.height - top - 0.01) / edge).toInt()
        for (y in maxOf(0, y0)..minOf(count - 1, y1)) for (x in x0..x1) {
            val key = "$z/${Math.floorMod(x, count)}/$y"
            keys.add(key)
            val tile = memory.get(key) ?: continue
            val px = left + x * edge
            val py = top + y * edge
            canvas.drawBitmap(tile, null, RectF(px.toFloat(), py.toFloat(), (px + edge + 0.5).toFloat(), (py + edge + 0.5).toFloat()), paint)
        }
        if (visible != keys) {
            visible = keys
            view.removeCallbacks(load)
            view.postDelayed(load, 180)
        }
    }

    fun destroy() {
        view.removeCallbacks(load)
        workers.shutdownNow()
        memory.evictAll()
    }
}
