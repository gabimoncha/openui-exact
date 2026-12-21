package exact.local.illustration

import exact.android.ExactModule
import exact.android.ExactModuleContext
import exact.android.ExactNativeEvents
import exact.android.ExactNativeFactory
import exact.android.ExactNativeInstance

// local/illustration on Android: `openui-drawing` (an SvgProps payload drawn on
// a Canvas) and `openui-map` (a native route map). See module.contract.

fun exactModule(context: ExactModuleContext): ExactModule = object : ExactModule(context) {
    override val views = mapOf(
        "openui-drawing" to ExactNativeFactory { module, props, events -> DrawingInstance(module, props, events) },
        "openui-map" to ExactNativeFactory { module, props, events -> MapInstance(module, props, events) },
    )
}

private class DrawingInstance(module: ExactModule, props: Map<String, String>, events: ExactNativeEvents) :
    ExactNativeInstance(events) {
    private var payload: String? = null
    private val drawing = DrawingView(
        module.androidContext,
        picked = { label -> events.event("picked", label) },
        sized = { w, h -> events.intrinsicSize(w, h) },
    )
    override val view = drawing

    init {
        setProps(props)
    }

    override fun setProps(props: Map<String, String>) {
        val next = props["payload"].orEmpty()
        if (next == payload) return
        payload = next
        drawing.update(next)
    }

    override fun destroy() = drawing.destroy()
}

private class MapInstance(module: ExactModule, props: Map<String, String>, events: ExactNativeEvents) :
    ExactNativeInstance(events) {
    private val map = RouteMapView(
        module.androidContext,
        picked = { label -> events.event("picked", label) },
        sized = { w, h -> events.intrinsicSize(w, h) },
    )
    override val view = map

    init {
        setProps(props)
    }

    override fun setProps(props: Map<String, String>) {
        map.update(props["geography"].orEmpty(), props["selected"].orEmpty(), props["command"].orEmpty())
    }

    override fun destroy() = map.destroy()
}
