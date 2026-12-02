package com.wavelink.mobile.service

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.CookieManager
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.wavelink.mobile.MainActivity
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MediaPlaybackModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        var instance: MediaPlaybackModule? = null

        @Volatile
        var pendingOAuthCallbackUrl: String? = null

        fun emitAction(action: String, value: Double? = null) {
            val map = Arguments.createMap().apply {
                putString("action", action)
                if (value != null) {
                    putDouble("value", value)
                }
            }
            instance?.sendEvent("onMediaAction", map)
        }

        fun emitOAuthCallback(url: String) {
            pendingOAuthCallbackUrl = url
            val map = Arguments.createMap().apply {
                putString("url", url)
            }
            instance?.sendEvent("onOAuthCallback", map)
        }
    }

    init {
        instance = this
    }

    override fun getName(): String = "MediaPlaybackModule"

    private fun sendEvent(eventName: String, params: WritableMap) {
        try {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, params)
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    @ReactMethod
    fun startService(metadata: ReadableMap) {
        val title = (if (metadata.hasKey("title")) metadata.getString("title") else null) ?: "WaveLink Audio"
        val artist = (if (metadata.hasKey("artist")) metadata.getString("artist") else null) ?: "Đang phát"
        val artwork = (if (metadata.hasKey("artwork")) metadata.getString("artwork") else null) ?: ""
        val isPlaying = if (metadata.hasKey("isPlaying")) metadata.getBoolean("isPlaying") else true
        val durationSec = if (metadata.hasKey("duration")) metadata.getDouble("duration") else 0.0
        val positionSec = if (metadata.hasKey("currentTime")) metadata.getDouble("currentTime") else 0.0
        val speed = if (metadata.hasKey("playbackSpeed")) metadata.getDouble("playbackSpeed").toFloat() else 1.0f

        val running = MediaPlaybackService.activeInstance
        if (running != null) {
            running.updateMetadataInProcess(title, artist, artwork, (durationSec * 1000).toLong())
            running.updateStateInProcess(isPlaying, (positionSec * 1000).toLong(), (durationSec * 1000).toLong(), speed)
            return
        }

        val intent = Intent(reactContext, MediaPlaybackService::class.java).apply {
            action = MediaPlaybackService.ACTION_START
            putExtra(MediaPlaybackService.EXTRA_TITLE, title)
            putExtra(MediaPlaybackService.EXTRA_ARTIST, artist)
            putExtra(MediaPlaybackService.EXTRA_ARTWORK, artwork)
            putExtra(MediaPlaybackService.EXTRA_IS_PLAYING, isPlaying)
            putExtra(MediaPlaybackService.EXTRA_DURATION, (durationSec * 1000).toLong())
            putExtra(MediaPlaybackService.EXTRA_POSITION, (positionSec * 1000).toLong())
            putExtra(MediaPlaybackService.EXTRA_SPEED, speed)
            putExtra(MediaPlaybackService.EXTRA_STARTED_AS_FOREGROUND, true)
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun updateState(isPlaying: Boolean, currentPosition: Double, duration: Double, playbackSpeed: Double) {
        val posMs = (currentPosition * 1000).toLong()
        val durMs = (duration * 1000).toLong()
        val speed = playbackSpeed.toFloat()

        val running = MediaPlaybackService.activeInstance
        if (running != null) {
            running.updateStateInProcess(isPlaying, posMs, durMs, speed)
            return
        }

        if (!isPlaying) return

        val intent = Intent(reactContext, MediaPlaybackService::class.java).apply {
            action = MediaPlaybackService.ACTION_UPDATE_STATE
            putExtra(MediaPlaybackService.EXTRA_IS_PLAYING, true)
            putExtra(MediaPlaybackService.EXTRA_POSITION, posMs)
            putExtra(MediaPlaybackService.EXTRA_DURATION, durMs)
            putExtra(MediaPlaybackService.EXTRA_SPEED, speed)
            putExtra(MediaPlaybackService.EXTRA_STARTED_AS_FOREGROUND, true)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun updateMetadata(metadata: ReadableMap) {
        val running = MediaPlaybackService.activeInstance ?: return
        val title = (if (metadata.hasKey("title")) metadata.getString("title") else null) ?: "WaveLink Audio"
        val artist = (if (metadata.hasKey("artist")) metadata.getString("artist") else null) ?: "Đang phát"
        val artwork = (if (metadata.hasKey("artwork")) metadata.getString("artwork") else null) ?: ""
        val durationSec = if (metadata.hasKey("duration")) metadata.getDouble("duration") else 0.0

        running.updateMetadataInProcess(title, artist, artwork, (durationSec * 1000).toLong())
    }

    @ReactMethod
    fun stopService() {
        if (MediaPlaybackService.activeInstance == null) return
        val intent = Intent(reactContext, MediaPlaybackService::class.java)
        try {
            reactContext.stopService(intent)
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun flushWebViewStorage() {
        try {
            CookieManager.getInstance().flush()
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun lockWebViewZoom() {
        val activity = currentActivity ?: return
        activity.runOnUiThread {
            MainActivity.applyWebViewZoomLock(activity)
        }
    }

    @ReactMethod
    fun isBatteryOptimizationIgnored(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                promise.resolve(true)
                return
            }
            val pm = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoring = pm?.isIgnoringBatteryOptimizations(reactContext.packageName) ?: true
            promise.resolve(ignoring)
        } catch (e: Exception) {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                promise.resolve(true)
                return
            }
            val pm = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm?.isIgnoringBatteryOptimizations(reactContext.packageName) == true) {
                promise.resolve(true)
                return
            }
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${reactContext.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (intent.resolveActivity(reactContext.packageManager) != null) {
                reactContext.startActivity(intent)
                promise.resolve(true)
                return
            }
            val fallbackIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(fallbackIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun setSystemTheme(isDark: Boolean) {
        val activity = currentActivity ?: return
        activity.runOnUiThread {
            MainActivity.applySystemTheme(activity, isDark)
        }
    }

    @ReactMethod
    fun moveTaskToBackground() {
        val activity = currentActivity ?: return
        activity.runOnUiThread {
            try {
                activity.moveTaskToBack(true)
            } catch (_: Exception) {}
        }
    }

    @ReactMethod
    fun hasDismissedBatteryPrompt(promise: Promise) {
        try {
            val prefs = reactContext.getSharedPreferences("wavelink_mobile_prefs", Context.MODE_PRIVATE)
            promise.resolve(prefs.getBoolean("battery_prompt_dismissed", false))
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun setDismissedBatteryPrompt(dismissed: Boolean) {
        try {
            val prefs = reactContext.getSharedPreferences("wavelink_mobile_prefs", Context.MODE_PRIVATE)
            prefs.edit().putBoolean("battery_prompt_dismissed", dismissed).apply()
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun consumePendingOAuthCallback(promise: Promise) {
        try {
            val url = pendingOAuthCallbackUrl
            pendingOAuthCallbackUrl = null
            promise.resolve(url)
        } catch (_: Exception) {
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun signInWithGoogleNative(serverClientId: String, promise: Promise) {
        val settled = AtomicBoolean(false)
        fun resolveResult(
            status: String,
            idToken: String? = null,
            email: String? = null,
            name: String? = null,
            picture: String? = null,
            errorType: String? = null,
            message: String? = null
        ) {
            if (!settled.compareAndSet(false, true)) return
            val map = Arguments.createMap().apply {
                putString("status", status)
                if (idToken != null) putString("idToken", idToken)
                if (email != null) putString("email", email)
                if (name != null) putString("name", name)
                if (picture != null) putString("picture", picture)
                if (errorType != null) putString("errorType", errorType)
                if (message != null) putString("message", message)
            }
            promise.resolve(map)
        }

        val activity = currentActivity
        if (activity == null) {
            resolveResult(
                status = "error",
                errorType = "NO_ACTIVITY",
                message = "Không tìm thấy màn hình ứng dụng"
            )
            return
        }

        val trimmedClientId = serverClientId.trim()
        if (trimmedClientId.isEmpty()) {
            resolveResult(
                status = "error",
                errorType = "INVALID_CLIENT_ID",
                message = "Thiếu cấu hình Google Client ID"
            )
            return
        }

        activity.runOnUiThread {
            try {
                val credentialManager = CredentialManager.create(activity)
                val signInWithGoogleOption = GetSignInWithGoogleOption.Builder(trimmedClientId).build()
                val request = GetCredentialRequest.Builder()
                    .addCredentialOption(signInWithGoogleOption)
                    .build()

                credentialManager.getCredentialAsync(
                    activity,
                    request,
                    null,
                    Executors.newSingleThreadExecutor(),
                    object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                        override fun onResult(result: GetCredentialResponse) {
                            try {
                                val cred = result.credential
                                if (
                                    cred is CustomCredential &&
                                    cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                                ) {
                                    val googleCred = GoogleIdTokenCredential.createFrom(cred.data)
                                    resolveResult(
                                        status = "success",
                                        idToken = googleCred.idToken,
                                        email = googleCred.id,
                                        name = googleCred.displayName ?: "",
                                        picture = googleCred.profilePictureUri?.toString() ?: ""
                                    )
                                } else {
                                    resolveResult(
                                        status = "error",
                                        errorType = "UNEXPECTED_CREDENTIAL",
                                        message = "Loại tài khoản Google không hợp lệ"
                                    )
                                }
                            } catch (e: Exception) {
                                resolveResult(
                                    status = "error",
                                    errorType = "CREDENTIAL_PARSE_ERROR",
                                    message = e.message ?: "Không thể đọc thông tin tài khoản Google"
                                )
                            }
                        }

                        override fun onError(e: GetCredentialException) {
                            if (e is GetCredentialCancellationException) {
                                resolveResult(
                                    status = "cancelled",
                                    errorType = e.type,
                                    message = "Đã hủy chọn tài khoản Google"
                                )
                            } else {
                                resolveResult(
                                    status = "error",
                                    errorType = e.type,
                                    message = e.errorMessage?.toString()
                                        ?: e.message
                                        ?: "Không thể mở chọn tài khoản Google trên thiết bị"
                                )
                            }
                        }
                    }
                )
            } catch (e: Exception) {
                resolveResult(
                    status = "error",
                    errorType = "CREDENTIAL_MANAGER_INIT_ERROR",
                    message = e.message ?: "Không thể khởi tạo đăng nhập Google trên thiết bị"
                )
            }
        }
    }

    @ReactMethod
    fun openAuthBrowser(url: String, promise: Promise) {
        try {
            val uri = Uri.parse(url)
            val colorParams = CustomTabColorSchemeParams.Builder()
                .setToolbarColor(Color.parseColor("#111113"))
                .build()
            val customTabsIntent = CustomTabsIntent.Builder()
                .setDefaultColorSchemeParams(colorParams)
                .setShowTitle(true)
                .setUrlBarHidingEnabled(true)
                .build()

            val starter = currentActivity
            if (starter != null) {
                starter.runOnUiThread {
                    try {
                        customTabsIntent.launchUrl(starter, uri)
                        promise.resolve(true)
                    } catch (_: Exception) {
                        promise.resolve(false)
                    }
                }
            } else {
                customTabsIntent.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(customTabsIntent.intent.setData(uri))
                promise.resolve(true)
            }
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }
}
