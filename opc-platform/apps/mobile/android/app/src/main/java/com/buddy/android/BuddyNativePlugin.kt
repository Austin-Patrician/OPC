package com.buddy.android

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * Capacitor bridge exposing Android-only capabilities to Buddy Mobile:
 * - ForegroundService keep-alive (`startKeepAlive` / `stopKeepAlive`)
 * - System Share Intent receiver (`getPendingShare` + `shareReceived` event)
 * - Runtime microphone permission prompt + Android OS SpeechRecognizer streaming
 */
@CapacitorPlugin(
    name = "BuddyNative",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
    ]
)
class BuddyNativePlugin : Plugin() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var speechRecognizer: SpeechRecognizer? = null
    private val speechGeneration = AtomicInteger(0)

    override fun load() {
        super.load()
        BuddyConnectionService.ensureChannels(context)
        synchronized(lock) {
            activePlugin = WeakReference(this)
        }
    }

    override fun handleOnDestroy() {
        speechGeneration.incrementAndGet()
        mainHandler.post { destroyRecognizerOnMain() }
        synchronized(lock) {
            if (activePlugin?.get() === this) {
                activePlugin = null
            }
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun startKeepAlive(call: PluginCall) {
        val hostName = call.getString("hostName") ?: "桌面 Buddy"
        try {
            BuddyConnectionService.start(context.applicationContext, hostName)
            call.resolve(JSObject().put("ok", true))
        } catch (err: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", err.message ?: "start_failed"))
        }
    }

    @PluginMethod
    fun stopKeepAlive(call: PluginCall) {
        try {
            BuddyConnectionService.stop(context.applicationContext)
            call.resolve(JSObject().put("ok", true))
        } catch (err: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", err.message ?: "stop_failed"))
        }
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            } else {
                Intent(Settings.ACTION_SETTINGS)
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                call.resolve(JSObject().put("ok", true))
            } catch (err: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "open_failed"))
            }
        }
    }

    @PluginMethod
    fun getPendingShare(call: PluginCall) {
        val payload = synchronized(lock) {
            val current = pendingShare
            pendingShare = null
            current
        }
        call.resolve(payload ?: JSObject())
    }

    @PluginMethod
    fun ensureMicrophonePermission(call: PluginCall) {
        if (hasMicrophonePermission()) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        requestPermissionForAlias("microphone", call, "microphonePermissionCallback")
    }

    @PermissionCallback
    private fun microphonePermissionCallback(call: PluginCall) {
        call.resolve(JSObject().put("granted", hasMicrophonePermission()))
    }

    @PluginMethod
    fun isNativeSpeechAvailable(call: PluginCall) {
        mainHandler.post {
            val available = try {
                SpeechRecognizer.isRecognitionAvailable(context)
            } catch (_: Exception) {
                false
            }
            call.resolve(
                JSObject()
                    .put("available", available)
                    .put("permissionGranted", hasMicrophonePermission())
            )
        }
    }

    @PluginMethod
    fun startNativeSpeech(call: PluginCall) {
        if (!hasMicrophonePermission()) {
            requestPermissionForAlias("microphone", call, "startNativeSpeechPermissionCallback")
            return
        }
        beginNativeSpeech(call)
    }

    @PermissionCallback
    private fun startNativeSpeechPermissionCallback(call: PluginCall) {
        if (!hasMicrophonePermission()) {
            call.resolve(
                JSObject()
                    .put("started", false)
                    .put("permissionDenied", true)
                    .put("fallbackRecommended", false)
                    .put("error", "microphone_permission_denied")
            )
            return
        }
        beginNativeSpeech(call)
    }

    @PluginMethod
    fun stopNativeSpeech(call: PluginCall) {
        mainHandler.post {
            try {
                speechRecognizer?.stopListening()
                call.resolve(JSObject().put("ok", true))
            } catch (err: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "stop_failed"))
            }
        }
    }

    @PluginMethod
    fun cancelNativeSpeech(call: PluginCall) {
        speechGeneration.incrementAndGet()
        mainHandler.post {
            destroyRecognizerOnMain()
            call.resolve(JSObject().put("ok", true))
        }
    }

    private fun hasMicrophonePermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun beginNativeSpeech(call: PluginCall) {
        val language = call.getString("language") ?: "auto"
        mainHandler.post {
            val available = try {
                SpeechRecognizer.isRecognitionAvailable(context)
            } catch (_: Exception) {
                false
            }
            if (!available) {
                call.resolve(
                    JSObject()
                        .put("started", false)
                        .put("permissionDenied", false)
                        .put("fallbackRecommended", true)
                        .put("error", "native_speech_unavailable")
                )
                return@post
            }

            destroyRecognizerOnMain()
            val generation = speechGeneration.incrementAndGet()
            var sawBeginningOfSpeech = false
            var hasEmittedText = false
            var lastMeterAt = 0L

            try {
                val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
                speechRecognizer = recognizer
                recognizer.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        emitNativeSpeech(JSObject().put("type", "ready"))
                    }

                    override fun onBeginningOfSpeech() {
                        if (speechGeneration.get() != generation) return
                        sawBeginningOfSpeech = true
                    }

                    override fun onRmsChanged(rmsdB: Float) {
                        if (speechGeneration.get() != generation) return
                        val now = System.currentTimeMillis()
                        if (now - lastMeterAt < 50L) return
                        lastMeterAt = now
                        val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                        emitNativeSpeech(JSObject().put("type", "level").put("level", normalized.toDouble()))
                    }

                    override fun onBufferReceived(buffer: ByteArray?) = Unit

                    override fun onEndOfSpeech() = Unit

                    override fun onError(error: Int) {
                        if (speechGeneration.get() != generation) return
                        speechGeneration.incrementAndGet()
                        destroyRecognizerOnMain()

                        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                            emitNativeSpeech(
                                JSObject()
                                    .put("type", "error")
                                    .put("code", error)
                                    .put("permissionDenied", true)
                                    .put("fallbackRecommended", false)
                                    .put("message", "系统未授予录音权限")
                            )
                            return
                        }

                        if ((error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) &&
                            (sawBeginningOfSpeech || hasEmittedText)
                        ) {
                            emitNativeSpeech(JSObject().put("type", "ended").put("reason", "no_speech"))
                            return
                        }

                        emitNativeSpeech(
                            JSObject()
                                .put("type", "error")
                                .put("code", error)
                                .put("permissionDenied", false)
                                .put("fallbackRecommended", !hasEmittedText)
                                .put("message", speechErrorMessage(error))
                        )
                    }

                    override fun onResults(results: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        val text = extractRecognitionText(results)
                        if (!text.isNullOrEmpty()) {
                            hasEmittedText = true
                            emitNativeSpeech(JSObject().put("type", "final").put("text", text))
                        }
                        speechGeneration.incrementAndGet()
                        destroyRecognizerOnMain()
                        emitNativeSpeech(JSObject().put("type", "ended"))
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        val text = extractRecognitionText(partialResults)
                        if (!text.isNullOrEmpty()) {
                            hasEmittedText = true
                            emitNativeSpeech(JSObject().put("type", "partial").put("text", text))
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) = Unit
                })

                val langTag = when (language) {
                    "zh" -> "zh-CN"
                    "en" -> "en-US"
                    else -> {
                        val currentTag = Locale.getDefault().toLanguageTag()
                        if (currentTag.isNullOrBlank()) "zh-CN" else currentTag
                    }
                }

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, langTag)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                }

                recognizer.startListening(intent)
                call.resolve(JSObject().put("started", true).put("language", langTag))
            } catch (err: Exception) {
                speechGeneration.incrementAndGet()
                destroyRecognizerOnMain()
                call.resolve(
                    JSObject()
                        .put("started", false)
                        .put("permissionDenied", false)
                        .put("fallbackRecommended", true)
                        .put("error", err.message ?: "native_speech_start_failed")
                )
            }
        }
    }

    private fun destroyRecognizerOnMain() {
        val current = speechRecognizer ?: return
        speechRecognizer = null
        try {
            current.cancel()
        } catch (_: Exception) {
            // Best-effort cancellation.
        }
        try {
            current.destroy()
        } catch (_: Exception) {
            // Best-effort teardown.
        }
    }

    private fun extractRecognitionText(bundle: Bundle?): String? {
        val list = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return null
        return list.firstOrNull()?.trim()
    }

    private fun speechErrorMessage(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
            "系统语音识别网络不可用"
        SpeechRecognizer.ERROR_AUDIO ->
            "系统语音采集失败"
        SpeechRecognizer.ERROR_CLIENT ->
            "手机系统语音服务初始化失败"
        SpeechRecognizer.ERROR_SERVER ->
            "手机系统语音服务不可用"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
            "手机系统语音引擎正忙"
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
            "未检测到语音内容"
        else ->
            "系统语音识别暂不可用（错误码 $code）"
    }

    private fun emitShare(payload: JSObject) {
        notifyListeners("shareReceived", payload, true)
    }

    private fun emitNativeSpeech(payload: JSObject) {
        notifyListeners("nativeSpeechEvent", payload, false)
    }

    companion object {
        private const val MAX_SHARED_FILE_BYTES = 12 * 1024 * 1024
        private val URL_REGEX = Regex("""https?://\S+""")
        private val lock = Any()
        private var activePlugin: WeakReference<BuddyNativePlugin>? = null
        private var pendingShare: JSObject? = null

        fun handleIncomingIntent(context: Context, intent: Intent?) {
            if (intent == null || intent.action != Intent.ACTION_SEND) return

            val payload = JSObject()
            var hasContent = false

            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
            if (!sharedText.isNullOrEmpty()) {
                payload.put("text", sharedText)
                val urlMatch = URL_REGEX.find(sharedText)?.value
                if (!urlMatch.isNullOrEmpty()) {
                    payload.put("url", urlMatch)
                }
                hasContent = true
            }

            val streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            if (streamUri != null) {
                val filePayload = readUriAsBase64(context, streamUri, intent.type)
                if (filePayload != null) {
                    payload.put("fileName", filePayload.fileName)
                    payload.put("mimeType", filePayload.mimeType)
                    payload.put("dataBase64", filePayload.dataBase64)
                    hasContent = true
                }
            }

            if (!hasContent) return

            val plugin = synchronized(lock) {
                val current = activePlugin?.get()
                if (current == null) {
                    pendingShare = payload
                }
                current
            }
            plugin?.emitShare(payload)
        }

        private data class SharedFileData(
            val fileName: String,
            val mimeType: String,
            val dataBase64: String
        )

        private fun readUriAsBase64(context: Context, uri: Uri, fallbackMime: String?): SharedFileData? {
            return try {
                val resolver = context.contentResolver
                var fileName = "shared-file"
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { fileName = it }
                        }
                    }
                }
                val mimeType = resolver.getType(uri) ?: fallbackMime ?: "application/octet-stream"
                val bytes = resolver.openInputStream(uri)?.use { input ->
                    val out = ByteArrayOutputStream()
                    val buffer = ByteArray(16 * 1024)
                    var total = 0
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_SHARED_FILE_BYTES) {
                            return null
                        }
                        out.write(buffer, 0, read)
                    }
                    out.toByteArray()
                } ?: return null

                SharedFileData(
                    fileName = fileName,
                    mimeType = mimeType,
                    dataBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}
