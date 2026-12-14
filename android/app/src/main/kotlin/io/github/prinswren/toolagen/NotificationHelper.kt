package io.github.prinswren.toolagen

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {
    const val CHANNEL_EDGING = "toolagen_edging"
    const val CHANNEL_BOUNTY = "toolagen_bounty"
    const val CHANNEL_MU_HELPER = "toolagen_mu_helper"

    fun ensureChannels(context: Context) {
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val edging = NotificationChannel(
            CHANNEL_EDGING,
            "Edging & Regen Alerts",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Overflow, buffed last fill tick, and away-tick reminders."
            enableVibration(true)
        }

        val bounty = NotificationChannel(
            CHANNEL_BOUNTY,
            "Bounty & MU Contract Alerts",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Alerts when an MU mercenary contract or ordered battle bounty goes live."
            enableVibration(true)
        }

        val muHelper = NotificationChannel(
            CHANNEL_MU_HELPER,
            "MU Helper Alerts",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Alerts when MU teammates post help requests you haven't helped yet."
            enableVibration(true)
        }

        mgr.createNotificationChannel(edging)
        mgr.createNotificationChannel(bounty)
        mgr.createNotificationChannel(muHelper)
    }

    fun getPermissionStatus(context: Context): String {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                "default"
            } else {
                "denied"
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            return if (granted) "granted" else "default"
        }
        return "granted"
    }

    fun canPostNotifications(context: Context): Boolean {
        return getPermissionStatus(context) == "granted"
    }

    fun showNotification(
        context: Context,
        channelKey: String,
        title: String,
        body: String,
        tag: String = "toolagen-alert",
        openUrl: String = ""
    ) {
        ensureChannels(context)
        if (!canPostNotifications(context)) return

        val channelId = when (channelKey) {
            "bounty" -> CHANNEL_BOUNTY
            "muhelper" -> CHANNEL_MU_HELPER
            else -> CHANNEL_EDGING
        }

        val tapIntent = if (openUrl.startsWith("https://")) {
            Intent(Intent.ACTION_VIEW, Uri.parse(openUrl)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
        } else {
            val tabName = when (channelKey) {
                "bounty" -> "bounty"
                "muhelper" -> "muhelper"
                else -> "edging"
            }
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("open_tab", tabName)
            }
        }

        val notificationId = (tag.hashCode() and 0x7FFFFFFF).coerceAtLeast(100)
        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_toolagen)
            .setColor(0xFF22C55E.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
        } catch (_: SecurityException) {
            // Permission revoked concurrently
        }
    }
}
