package io.github.prinswren.toolagen

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class EdgingAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = intent.getStringExtra("kind") ?: return
        val dedupKey = intent.getStringExtra("dedup_key") ?: ""
        val title = intent.getStringExtra("title") ?: "Toolagen Alert"
        val body = intent.getStringExtra("body") ?: ""

        when (kind) {
            "full" -> {
                if (dedupKey.isNotEmpty() && AlertStorage.getFiredFull(context) == dedupKey) return
                AlertStorage.setFiredFull(context, dedupKey)
            }
            "buff" -> {
                if (dedupKey.isNotEmpty() && AlertStorage.getFiredBuff(context) == dedupKey) return
                AlertStorage.setFiredBuff(context, dedupKey)
            }
            "ticks" -> {
                if (dedupKey.isNotEmpty() && AlertStorage.getFiredTicks(context) == dedupKey) return
                AlertStorage.setFiredTicks(context, dedupKey)
            }
        }

        NotificationHelper.showNotification(
            context = context,
            channelKey = "edging",
            title = title,
            body = body,
            tag = "toolagen-edge-$kind-$dedupKey"
        )
    }
}
