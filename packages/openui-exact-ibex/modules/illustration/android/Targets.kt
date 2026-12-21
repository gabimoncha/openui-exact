package exact.local.illustration

import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeProvider
import android.widget.Button

/**
 * Virtual accessibility nodes over a canvas view: each labelled layer or map
 * marker is a button TalkBack can focus, read, and activate, without androidx.
 */
@Suppress("DEPRECATION")
internal class VirtualTargets(
    private val host: View,
    private val items: () -> List<Pair<String, RectF>>,
    private val selected: (String) -> Boolean,
    private val activate: (String) -> Unit,
    private val describe: (String) -> String = { it },
) {
    private var cached: List<Pair<String, RectF>>? = null
    private var focused = INVALID
    private var hovered = INVALID

    private fun list(): List<Pair<String, RectF>> = cached ?: items().also { cached = it }

    fun invalidateTargets() {
        cached = null
        val manager = host.context.getSystemService(AccessibilityManager::class.java) ?: return
        if (!manager.isEnabled || !host.isAttachedToWindow) return
        val event = AccessibilityEvent.obtain(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
        event.contentChangeTypes = AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE
        event.setSource(host)
        host.parent?.requestSendAccessibilityEvent(host, event)
    }

    private fun send(id: Int, type: Int) {
        val manager = host.context.getSystemService(AccessibilityManager::class.java) ?: return
        if (!manager.isEnabled) return
        val event = AccessibilityEvent.obtain(type)
        event.setSource(host, id)
        event.packageName = host.context.packageName
        event.className = Button::class.java.name
        list().getOrNull(id)?.let { event.text.add(describe(it.first)) }
        host.parent?.requestSendAccessibilityEvent(host, event)
    }

    /** Touch exploration: move the virtual hover between targets. */
    fun hover(event: MotionEvent): Boolean {
        val manager = host.context.getSystemService(AccessibilityManager::class.java) ?: return false
        if (!manager.isEnabled || !manager.isTouchExplorationEnabled) return false
        val id = when (event.action) {
            MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE ->
                list().indexOfLast { it.second.contains(event.x, event.y) }
            else -> INVALID
        }
        if (id != hovered) {
            if (hovered != INVALID) send(hovered, AccessibilityEvent.TYPE_VIEW_HOVER_EXIT)
            hovered = id
            if (id != INVALID) send(id, AccessibilityEvent.TYPE_VIEW_HOVER_ENTER)
        }
        return id != INVALID
    }

    val provider = object : AccessibilityNodeProvider() {
        override fun createAccessibilityNodeInfo(virtualViewId: Int): AccessibilityNodeInfo? {
            if (virtualViewId == HOST_VIEW_ID) {
                val info = AccessibilityNodeInfo.obtain(host)
                host.onInitializeAccessibilityNodeInfo(info)
                for (i in list().indices) info.addChild(host, i)
                return info
            }
            val (label, box) = list().getOrNull(virtualViewId) ?: return null
            val info = AccessibilityNodeInfo.obtain(host, virtualViewId)
            info.setParent(host)
            info.packageName = host.context.packageName
            info.className = Button::class.java.name
            info.text = describe(label)
            info.isEnabled = true
            info.isClickable = true
            info.isFocusable = true
            info.isVisibleToUser = true
            info.isSelected = selected(label)
            info.isAccessibilityFocused = focused == virtualViewId
            info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK)
            info.addAction(
                if (focused == virtualViewId) AccessibilityNodeInfo.AccessibilityAction.ACTION_CLEAR_ACCESSIBILITY_FOCUS
                else AccessibilityNodeInfo.AccessibilityAction.ACTION_ACCESSIBILITY_FOCUS,
            )
            val local = Rect()
            box.roundOut(local)
            local.intersect(0, 0, host.width, host.height)
            info.setBoundsInParent(local)
            val origin = IntArray(2)
            host.getLocationOnScreen(origin)
            local.offset(origin[0], origin[1])
            info.setBoundsInScreen(local)
            return info
        }

        override fun performAction(virtualViewId: Int, action: Int, arguments: Bundle?): Boolean {
            if (virtualViewId == HOST_VIEW_ID) return host.performAccessibilityAction(action, arguments)
            val (label, _) = list().getOrNull(virtualViewId) ?: return false
            return when (action) {
                AccessibilityNodeInfo.ACTION_CLICK -> {
                    activate(label)
                    send(virtualViewId, AccessibilityEvent.TYPE_VIEW_CLICKED)
                    true
                }
                AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS -> {
                    if (focused == virtualViewId) return false
                    if (focused != INVALID) send(focused, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED)
                    focused = virtualViewId
                    host.invalidate()
                    send(virtualViewId, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED)
                    true
                }
                AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> {
                    if (focused != virtualViewId) return false
                    focused = INVALID
                    host.invalidate()
                    send(virtualViewId, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED)
                    true
                }
                else -> false
            }
        }
    }

    /** The target TalkBack has focused, so the view can ring it. */
    fun focusedBox(): RectF? = list().getOrNull(focused)?.second

    private companion object {
        const val INVALID = Int.MIN_VALUE
    }
}
