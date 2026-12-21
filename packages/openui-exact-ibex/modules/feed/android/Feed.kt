package exact.local.feed

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import exact.android.ExactModule
import exact.android.ExactModuleContext
import exact.android.ExactNativeEvents
import exact.android.ExactNativeFactory
import exact.android.ExactNativeInstance
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import org.json.JSONException
import org.json.JSONObject

// local/feed on Android: `openui-feed` reads one OpenUI Lang server-sent event
// stream per distinct `endpoint` and reports the cumulative program text.
// `partial(text)` fires promptly, then at most every 50 ms; `complete(text)`
// fires on the server's `end` event; `problem()` fires on anything else that
// stops the stream. The view itself is empty. See module.contract.

fun exactModule(context: ExactModuleContext): ExactModule = object : ExactModule(context) {
    override val views = mapOf(
        "openui-feed" to ExactNativeFactory { module, props, events -> FeedInstance(module, props, events) },
    )
}

private const val MAX_BYTES = 2 * 1024 * 1024
private const val THROTTLE_MS = 50L

private class FeedInstance(module: ExactModule, props: Map<String, String>, events: ExactNativeEvents) :
    ExactNativeInstance(events) {
    private val main = Handler(Looper.getMainLooper())
    private var endpoint: String? = null
    private var current: Feed? = null
    override val view = View(module.androidContext)

    init {
        setProps(props)
    }

    override fun setProps(props: Map<String, String>) {
        val next = props["endpoint"].orEmpty()
        if (next == endpoint) return
        endpoint = next
        current?.cancel()
        current = null
        if (next.isEmpty()) return
        current = Feed(next, main, events).also { it.start() }
    }

    override fun destroy() {
        endpoint = null
        current?.cancel()
        current = null
    }
}

/** One cancellable GET. Events reach Contract only from the main thread, and only while live. */
private class Feed(private val endpoint: String, private val main: Handler, private val events: ExactNativeEvents) {
    @Volatile private var cancelled = false
    @Volatile private var connection: HttpURLConnection? = null
    private var finished = false // main thread only
    private var sent: String? = null // main thread only
    private val lock = Any()
    private val text = StringBuilder() // guarded by lock
    private var scheduled = false // guarded by lock
    private var lastFlush = 0L // guarded by lock
    private val flush = Runnable { flushPartial() }

    fun start() {
        val url = trusted(endpoint)
        if (url == null) {
            main.post { settle { events.event("problem") } }
            return
        }
        Thread({ run(url) }, "openui-feed").apply { isDaemon = true }.start()
    }

    fun cancel() {
        cancelled = true
        main.removeCallbacks(flush)
        val open = connection ?: return
        // disconnect() can touch the socket, so keep it off the main thread.
        Thread { open.disconnect() }.start()
    }

    private fun live() = !cancelled && !finished

    /** Runs `body` once, on the main thread, for a live feed, and ends the feed. */
    private fun settle(body: () -> Unit) {
        if (!live()) return
        finished = true
        main.removeCallbacks(flush)
        body()
    }

    private fun flushPartial() {
        if (!live()) return
        val snapshot = synchronized(lock) {
            scheduled = false
            lastFlush = SystemClock.uptimeMillis()
            text.toString()
        }
        if (snapshot == sent) return
        sent = snapshot
        events.event("partial", snapshot)
    }

    private fun append(delta: String) {
        if (delta.isEmpty()) return
        synchronized(lock) {
            text.append(delta)
            if (scheduled) return
            scheduled = true
            val wait = (lastFlush + THROTTLE_MS - SystemClock.uptimeMillis()).coerceAtLeast(0L)
            main.postDelayed(flush, wait)
        }
    }

    private fun complete() {
        main.post {
            settle {
                val full = synchronized(lock) { text.toString() }
                events.event("complete", full)
            }
        }
    }

    private fun fail() {
        main.post { settle { events.event("problem") } }
    }

    private fun run(url: URL) {
        var conn: HttpURLConnection? = null
        try {
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                useCaches = false
                doInput = true
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("Accept", "text/event-stream")
                setRequestProperty("Cache-Control", "no-store")
                setRequestProperty("Accept-Encoding", "identity")
            }
            connection = conn
            if (cancelled) return
            if (conn.responseCode != 200) return fail()
            val type = conn.contentType.orEmpty().substringBefore(';').trim()
            if (!type.equals("text/event-stream", ignoreCase = true)) return fail()
            val outcome = conn.inputStream.use { read(it) }
            when (outcome) {
                Outcome.End -> complete()
                Outcome.Problem -> fail()
                Outcome.Cancelled -> Unit
            }
        } catch (_: IOException) {
            fail()
        } catch (_: RuntimeException) {
            fail()
        } finally {
            connection = null
            conn?.disconnect()
        }
    }

    private enum class Outcome { End, Problem, Cancelled }

    /** Reads the event stream to its `end` event. CR, LF and CRLF all end a line. */
    private fun read(input: java.io.InputStream): Outcome {
        val parser = Parser()
        val line = ByteArrayOutputStream()
        val buffer = ByteArray(8 * 1024)
        var total = 0
        var afterCr = false
        while (true) {
            if (cancelled) return Outcome.Cancelled
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > MAX_BYTES) return Outcome.Problem
            for (i in 0 until count) {
                val byte = buffer[i]
                if (afterCr) {
                    afterCr = false
                    if (byte == LF) continue
                }
                if (byte == CR || byte == LF) {
                    afterCr = byte == CR
                    val decoded = decode(line.toByteArray()) ?: return Outcome.Problem
                    line.reset()
                    when (parser.line(decoded)) {
                        Step.Continue -> Unit
                        Step.End -> return Outcome.End
                        Step.Problem -> return Outcome.Problem
                    }
                } else {
                    line.write(byte.toInt())
                }
            }
        }
        // EOF before `end`, including a final event without its blank line.
        return if (cancelled) Outcome.Cancelled else Outcome.Problem
    }

    private enum class Step { Continue, End, Problem }

    /** The SSE field parser: `event` and `data` lines, dispatched on a blank line. */
    private inner class Parser {
        private var first = true
        private var event: String? = null
        private val data = StringBuilder()
        private var hasData = false

        fun line(raw: String): Step {
            val line = if (first && raw.startsWith('\uFEFF')) raw.substring(1) else raw
            first = false
            if (line.isEmpty()) return dispatch()
            if (line[0] == ':') return Step.Continue
            val colon = line.indexOf(':')
            val field = if (colon < 0) line else line.substring(0, colon)
            var value = if (colon < 0) "" else line.substring(colon + 1)
            if (value.startsWith(' ')) value = value.substring(1)
            when (field) {
                "event" -> event = value
                "data" -> {
                    if (hasData) data.append('\n')
                    data.append(value)
                    hasData = true
                }
                else -> Unit // id, retry and unknown fields carry nothing here.
            }
            return Step.Continue
        }

        private fun dispatch(): Step {
            val type = event?.takeIf { it.isNotEmpty() } ?: "message"
            val payload = data.toString()
            val any = hasData || event != null
            event = null
            data.setLength(0)
            hasData = false
            if (!any) return Step.Continue
            return when (type) {
                "end" -> Step.End
                "error" -> Step.Problem
                "message" -> if (payload.isEmpty()) Step.Continue else delta(payload)
                else -> Step.Continue
            }
        }

        private fun delta(payload: String): Step {
            val t = try {
                JSONObject(payload).opt("t") as? String
            } catch (_: JSONException) {
                null
            } ?: return Step.Problem
            append(t)
            return Step.Continue
        }
    }
}

private const val CR: Byte = '\r'.code.toByte()
private const val LF: Byte = '\n'.code.toByte()

/** Strict UTF-8: a malformed or truncated sequence is a bad frame. */
private fun decode(bytes: ByteArray): String? = try {
    Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes))
        .toString()
} catch (_: CharacterCodingException) {
    null
}

/** HTTPS with a host, or plain HTTP to 127.0.0.1 on an explicit port. No user info. */
private fun trusted(endpoint: String): URL? {
    val uri = try {
        URI(endpoint)
    } catch (_: Exception) {
        return null
    }
    if (!uri.isAbsolute || uri.isOpaque || uri.rawUserInfo != null) return null
    val host = uri.host ?: return null
    val ok = when (uri.scheme?.lowercase()) {
        "https" -> host.isNotEmpty()
        "http" -> host == "127.0.0.1" && uri.port in 1..65535
        else -> false
    }
    if (!ok) return null
    return try {
        uri.toURL()
    } catch (_: Exception) {
        null
    }
}
