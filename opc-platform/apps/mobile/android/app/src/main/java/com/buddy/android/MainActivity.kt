package com.buddy.android

import android.content.Intent
import android.os.Bundle
import android.view.ViewGroup
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        // Custom Capacitor plugins MUST be registered before super.onCreate(savedInstanceState).
        registerPlugin(BuddyNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        installKeyboardInsetHandler()
        BuddyNativePlugin.handleIncomingIntent(this, intent)
    }

    override fun onResume() {
        super.onResume()
        syncWindowInsets()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            syncWindowInsets()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        BuddyNativePlugin.handleIncomingIntent(this, intent)
    }

    private fun syncWindowInsets() {
        val contentView = findViewById<ViewGroup>(android.R.id.content) ?: return
        ViewCompat.requestApplyInsets(contentView)
        window?.decorView?.post {
            ViewCompat.requestApplyInsets(contentView)
        }
    }

    private fun installKeyboardInsetHandler() {
        val contentView = findViewById<ViewGroup>(android.R.id.content) ?: return
        ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
            val child = (view as? ViewGroup)?.getChildAt(0)
            if (child != null) {
                val lp = child.layoutParams
                if (lp != null && lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
                    lp.height = ViewGroup.LayoutParams.MATCH_PARENT
                    child.layoutParams = lp
                }

                val rawImeBottom = if (insets.isVisible(WindowInsetsCompat.Type.ime())) {
                    insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
                } else {
                    0
                }

                val decorHeight = window?.decorView?.height ?: 0
                val belowContent = if (decorHeight > 0) {
                    val loc = IntArray(2)
                    view.getLocationInWindow(loc)
                    (decorHeight - (loc[1] + view.height)).coerceAtLeast(0)
                } else {
                    0
                }

                val effectiveImeBottom = (rawImeBottom - belowContent).coerceAtLeast(0)
                if (child.paddingBottom != effectiveImeBottom) {
                    child.setPadding(
                        child.paddingLeft,
                        child.paddingTop,
                        child.paddingRight,
                        effectiveImeBottom,
                    )
                }
            }

            // Strip IME insets before forwarding so systemBars/displayCutout keep driving
            // CSS env(safe-area-inset-*) while Chromium WebView does not double-shrink.
            // Note: setInsetsIgnoringVisibility(ime(), ...) is intentionally omitted because
            // AndroidX / platform WindowInsets throws IllegalArgumentException for IME types.
            try {
                WindowInsetsCompat.Builder(insets)
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .build()
            } catch (_: Throwable) {
                insets
            }
        }
        syncWindowInsets()
    }
}
