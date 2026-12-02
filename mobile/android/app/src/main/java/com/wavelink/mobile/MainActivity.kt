package com.wavelink.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.WindowCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.wavelink.mobile.service.MediaPlaybackModule

class MainActivity : ReactActivity() {

    companion object {
        private val LIGHT_BG = Color.parseColor("#F6F5F0")
        private val DARK_BG = Color.parseColor("#141418")

        fun applySystemTheme(activity: Activity?, isDark: Boolean) {
            val window = activity?.window ?: return
            val decor = window.decorView
            val bgColor = if (isDark) DARK_BG else LIGHT_BG
            try {
                window.statusBarColor = bgColor
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    window.navigationBarColor = bgColor
                }
                val controller = WindowCompat.getInsetsController(window, decor)
                controller.isAppearanceLightStatusBars = !isDark
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    controller.isAppearanceLightNavigationBars = !isDark
                }
            } catch (_: Exception) {}
        }

        fun applyWebViewZoomLock(activity: Activity?) {
            val root = activity?.window?.decorView ?: return
            lockWebViewsInHierarchy(root)
        }

        private fun lockWebViewsInHierarchy(view: View) {
            if (view is WebView) {
                try {
                    view.settings.apply {
                        setSupportZoom(false)
                        builtInZoomControls = false
                        displayZoomControls = false
                        useWideViewPort = true
                        loadWithOverviewMode = true
                        mediaPlaybackRequiresUserGesture = false
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        // Keep renderer process at IMPORTANT priority even when screen is off or app is backgrounded
                        view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
                    }
                } catch (_: Exception) {}
            } else if (view is ViewGroup) {
                for (i in 0 until view.childCount) {
                    lockWebViewsInHierarchy(view.getChildAt(i))
                }
            }
        }
    }

    override fun getMainComponentName(): String = "WaveLinkMobile"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        handleOAuthIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleOAuthIntent(intent)
    }

    private fun handleOAuthIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "wavelink" && data.host == "oauth-callback") {
            MediaPlaybackModule.emitOAuthCallback(data.toString())
        }
    }

    override fun onResume() {
        super.onResume()
        applyWebViewZoomLock(this)
    }

    override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
        if (ev != null && ev.pointerCount > 1) {
            // Block multi-finger pinch-to-zoom gestures natively across the entire WebView shell
            return true
        }
        return super.dispatchTouchEvent(ev)
    }
}
