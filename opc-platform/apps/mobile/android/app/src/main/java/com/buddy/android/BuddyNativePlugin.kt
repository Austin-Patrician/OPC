package com.buddy.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.IntentCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference

/**
 * Capacitor bridge exposing Android-only capabilities to Buddy Mobile:
 * - ForegroundService keep-alive (`startKeepAlive` / `stopKeepAlive`)
 * - System Share Intent receiver (`getPendingShare` + `shareReceived` event)
 */
@CapacitorPlugin(name = "BuddyNative")
class BuddyNativePlugin : Plugin() {

    override fun load() {
        super.load()
        BuddyConnectionService.ensureChannels(context)
        synchronized(lock) {
            activePlugin = WeakReference(this)
        }
    }

    override fun handleOnDestroy() {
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
    fun getPendingShare(call: PluginCall) {
        val payload = synchronized(lock) {
            val current = pendingShare
            pendingShare = null
            current
        }
        call.resolve(payload ?: JSObject())
    }

    private fun emitShare(payload: JSObject) {
        notifyListeners("shareReceived", payload, true)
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
