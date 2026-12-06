package com.buddy.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Low-priority Android ForegroundService (`dataSync`) that keeps Buddy's encrypted
 * desktop WebSocket session alive while the user switches apps or locks the screen.
 */
class BuddyConnectionService : Service() {

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        ensureChannels(this)
        val hostName = intent?.getStringExtra(EXTRA_HOST_NAME)?.takeIf { it.isNotBlank() } ?: "桌面 Buddy"

        val launchIntent = Intent(this, MainActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntentFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingIntentFlags)

        val notification = NotificationCompat.Builder(this, CHANNEL_KEEPALIVE)
            .setSmallIcon(R.drawable.ic_stat_buddy)
            .setColor(Color.parseColor("#168352"))
            .setContentTitle("Buddy 已连接")
            .setContentText("正在保持与「$hostName」的端到端加密连接")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(pendingIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_KEEPALIVE = "buddy_keepalive"
        const val CHANNEL_DEFAULT = "buddy_default"
        const val CHANNEL_URGENT = "buddy_urgent"

        private const val NOTIFICATION_ID = 41001
        private const val EXTRA_HOST_NAME = "extra_host_name"
        private const val ACTION_START = "com.buddy.android.action.START_KEEPALIVE"
        private const val ACTION_STOP = "com.buddy.android.action.STOP_KEEPALIVE"

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

            val keepAlive = NotificationChannel(
                CHANNEL_KEEPALIVE,
                "远程连接保活",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "保持与桌面 Buddy 的加密连接，防止系统休眠断线"
                setShowBadge(false)
            }

            val defaultCh = NotificationChannel(
                CHANNEL_DEFAULT,
                "Buddy 消息与任务进展",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "桌面 Buddy 的新回复与任务完成通知"
            }

            val urgentCh = NotificationChannel(
                CHANNEL_URGENT,
                "高优审批与浏览器接管",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "需要你立即确认的操作审批、登录或验证码接管提醒"
            }

            nm.createNotificationChannels(listOf(keepAlive, defaultCh, urgentCh))
        }

        fun start(context: Context, hostName: String) {
            val intent = Intent(context, BuddyConnectionService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_HOST_NAME, hostName)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, BuddyConnectionService::class.java).apply {
                action = ACTION_STOP
            }
            context.stopService(intent)
        }
    }
}
