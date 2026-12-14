package io.github.prinswren.toolagen

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONObject
import java.util.concurrent.TimeUnit

object AlertScheduler {
    private const val WORK_NAME = "toolagen_background_sync"
    private const val REQ_ALARM_FULL = 4001
    private const val REQ_ALARM_BUFF = 4002
    private const val REQ_ALARM_TICKS = 4003

    fun applyConfig(context: Context, config: JSONObject) {
        val userId = config.optString("userId", "")
        val username = config.optString("username", "Player")
        val edging = config.optJSONObject("edging")
        val bounty = config.optJSONObject("bounty")
        val muHelper = config.optJSONObject("muHelper")

        val nowMs = System.currentTimeMillis()

        // 1. Schedule or cancel exact/idle OS alarms for armed Edging timestamps
        if (edging != null) {
            val fullEnabled = edging.optBoolean("full", false)
            val fullAlarmMs = edging.optLong("fullAlarmMs", 0L)
            val fullCycleKey = edging.optString("fullCycleKey", "")
            if (fullEnabled && fullAlarmMs > nowMs + 5_000L && AlertStorage.getFiredFull(context) != fullCycleKey) {
                scheduleAlarm(
                    context = context,
                    requestCode = REQ_ALARM_FULL,
                    triggerAtMs = fullAlarmMs,
                    kind = "full",
                    dedupKey = fullCycleKey,
                    title = "Toolagen — Next Tick Will Overflow",
                    body = "$username: Next regen tick will cap your Health or Food. Spend now to avoid waste!"
                )
            } else {
                cancelAlarm(context, REQ_ALARM_FULL)
            }

            val buffEnabled = edging.optBoolean("buff", false)
            val buffAlarmMs = edging.optLong("buffAlarmMs", 0L)
            val buffSessionKey = edging.optString("buffSessionKey", "")
            if (buffEnabled && buffAlarmMs > nowMs + 5_000L && buffSessionKey.isNotEmpty() && AlertStorage.getFiredBuff(context) != buffSessionKey) {
                scheduleAlarm(
                    context = context,
                    requestCode = REQ_ALARM_BUFF,
                    triggerAtMs = buffAlarmMs,
                    kind = "buff",
                    dedupKey = buffSessionKey,
                    title = "Toolagen — Buffed Fill Tick Reached!",
                    body = "$username: Your buff is active and your last fill tick has landed — dump hits now!"
                )
            } else {
                cancelAlarm(context, REQ_ALARM_BUFF)
            }

            val ticksEnabled = edging.optBoolean("ticks", false)
            val ticksAlarmMs = edging.optLong("ticksAlarmMs", 0L)
            val ticksKey = edging.optString("ticksKey", "")
            val ticksCount = edging.optInt("ticksArmedCount", 0)
            if (ticksEnabled && ticksAlarmMs > nowMs + 5_000L && ticksKey.isNotEmpty() && AlertStorage.getFiredTicks(context) != ticksKey) {
                scheduleAlarm(
                    context = context,
                    requestCode = REQ_ALARM_TICKS,
                    triggerAtMs = ticksAlarmMs,
                    kind = "ticks",
                    dedupKey = ticksKey,
                    title = "Toolagen — $ticksCount Ticks Passed!",
                    body = "$username: Your $ticksCount-tick away window is complete."
                )
            } else {
                cancelAlarm(context, REQ_ALARM_TICKS)
            }
        } else {
            cancelAlarm(context, REQ_ALARM_FULL)
            cancelAlarm(context, REQ_ALARM_BUFF)
            cancelAlarm(context, REQ_ALARM_TICKS)
        }

        // 2. Schedule or cancel periodic 15-min WorkManager background sync for set-and-forget detection
        val needsPolling = userId.isNotEmpty() && (
            (edging?.optBoolean("full", false) == true) ||
            (edging?.optBoolean("buff", false) == true) ||
            (bounty?.optBoolean("enabled", false) == true) ||
            (muHelper?.optBoolean("enabled", false) == true)
        )

        val workManager = WorkManager.getInstance(context)
        if (needsPolling) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = PeriodicWorkRequestBuilder<ToolagenSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            workManager.enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
            )
        } else {
            workManager.cancelUniqueWork(WORK_NAME)
        }
    }

    fun rescheduleFromStorage(context: Context) {
        val cfg = AlertStorage.getConfig(context) ?: return
        applyConfig(context, cfg)
    }

    fun scheduleAlarm(
        context: Context,
        requestCode: Int,
        triggerAtMs: Long,
        kind: String,
        dedupKey: String,
        title: String,
        body: String
    ) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, EdgingAlarmReceiver::class.java).apply {
            putExtra("kind", kind)
            putExtra("dedup_key", dedupKey)
            putExtra("title", title)
            putExtra("body", body)
        }
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            alarmManager.canScheduleExactAlarms()
        } else {
            true
        }

        try {
            if (canExact) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
            }
        } catch (_: SecurityException) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
        }
    }

    fun cancelAlarm(context: Context, requestCode: Int) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, EdgingAlarmReceiver::class.java)
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pendingIntent != null) {
            alarmManager.cancel(pendingIntent)
            pendingIntent.cancel()
        }
    }

    const val REQ_FULL = REQ_ALARM_FULL
    const val REQ_BUFF = REQ_ALARM_BUFF
}
