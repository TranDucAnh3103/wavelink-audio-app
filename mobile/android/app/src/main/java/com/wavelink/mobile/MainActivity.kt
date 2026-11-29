package com.wavelink.mobile

import android.app.Activity
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

    companion object {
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
                    }
                } catch (_: Exception) {}
            } else if (view is ViewGroup) {
                for (i in 0 until view.childCount) {
                    lockWebViewsInHierarchy(view.getChildAt(i))
                }
            }
        }
    }

    private var globalLayoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null

    override fun getMainComponentName(): String = "WaveLinkMobile"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val decor = window?.decorView ?: return
        val listener = ViewTreeObserver.OnGlobalLayoutListener {
            applyWebViewZoomLock(this)
        }
        globalLayoutListener = listener
        decor.viewTreeObserver.addOnGlobalLayoutListener(listener)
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

    override fun onDestroy() {
        val listener = globalLayoutListener
        if (listener != null) {
            try {
                window?.decorView?.viewTreeObserver?.removeOnGlobalLayoutListener(listener)
            } catch (_: Exception) {}
            globalLayoutListener = null
        }
        super.onDestroy()
    }
}
