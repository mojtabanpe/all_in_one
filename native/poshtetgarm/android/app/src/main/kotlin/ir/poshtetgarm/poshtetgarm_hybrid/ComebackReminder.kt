package ir.poshtetgarm.poshtetgarm_hybrid

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.TimeUnit

/** An offline schedule by itself never authorizes a comeback reminder. */
class ComebackReminder : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = preferences(context)
        val ticket = prefs.getString("ticket", null) ?: return
        val title = prefs.getString("title", null) ?: return
        val at = prefs.getLong("at", 0)
        val now = System.currentTimeMillis()
        val until = at + TimeUnit.HOURS.toMillis(10)
        if (now >= until) {
            clearIfCurrent(context, ticket)
            return
        }
        if (intent.action != ACTION_ALARM || now < at) {
            schedule(context, maxOf(at, now))
            return
        }
        val notifications = NotificationManagerCompat.from(context)
        val manager = context.getSystemService(NotificationManager::class.java)
        val channelBlocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE
        if (!notifications.areNotificationsEnabled() || channelBlocked) return
        val pending = goAsync()
        Thread {
            try {
                val allowed = checkDelivery(ticket)
                if (allowed && clearIfCurrent(context, ticket)) {
                    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
                    val open = launch?.let {
                        PendingIntent.getActivity(context, NOTIFICATION_ID, it,
                            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    }
                    val notice = NotificationCompat.Builder(context, CHANNEL)
                        .setSmallIcon(R.drawable.ic_stat_notification)
                        .setContentTitle(title)
                        .setContentText("Poshtetgarm")
                        .setContentIntent(open)
                        .setAutoCancel(true)
                        .build()
                    try {
                        notifications.notify(NOTIFICATION_ID, notice)
                    } catch (_: SecurityException) {
                        // The OS notification permission changed while this request was running.
                    }
                } else {
                    clearIfCurrent(context, ticket)
                }
            } catch (_: IOException) {
                val retry = System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(30)
                synchronized(ComebackReminder::class.java) {
                    if (retry < until && prefs.getString("ticket", null) == ticket) {
                        schedule(context, retry)
                    }
                }
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun checkDelivery(ticket: String): Boolean {
        val connection = URL("https://poshtetgarm.ir/api/push/comeback-local/claim")
            .openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 3500
            connection.readTimeout = 3500
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            val body = JSONObject().put("ticket", ticket).toString().toByteArray()
            connection.setFixedLengthStreamingMode(body.size)
            connection.outputStream.use { it.write(body) }
            val status = connection.responseCode
            if (status == 429 || status >= 500) throw IOException("Comeback check unavailable")
            return status == 200 && connection.inputStream.bufferedReader().use {
                JSONObject(it.readText()).optBoolean("allowed")
            }
        } catch (_: org.json.JSONException) {
            return false
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val ACTION_ALARM = "ir.poshtetgarm.hybrid.COMEBACK"
        private const val CHANNEL = "reminders"
        private const val NOTIFICATION_ID = 5091

        private fun preferences(context: Context) =
            context.getSharedPreferences("comeback-reminder", Context.MODE_PRIVATE)

        private fun alarm(context: Context) = PendingIntent.getBroadcast(
            context, NOTIFICATION_ID, Intent(context, ComebackReminder::class.java).setAction(ACTION_ALARM),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        private fun schedule(context: Context, at: Long) {
            context.getSystemService(AlarmManager::class.java)
                .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(context))
        }

        private fun clearIfCurrent(context: Context, ticket: String): Boolean =
            synchronized(ComebackReminder::class.java) {
                val prefs = preferences(context)
                if (prefs.getString("ticket", null) != ticket) return@synchronized false
                prefs.edit().clear().apply()
                true
            }

        fun replace(context: Context, ticket: String?, at: Long?, title: String?) {
            synchronized(ComebackReminder::class.java) {
                context.getSystemService(AlarmManager::class.java).cancel(alarm(context))
                val prefs = preferences(context).edit().clear()
                val validTicket = try {
                    ticket != null && UUID.fromString(ticket).toString() == ticket
                } catch (_: IllegalArgumentException) {
                    false
                }
                if (!validTicket || at == null || at <= System.currentTimeMillis() || title.isNullOrBlank()) {
                    prefs.apply()
                    return
                }
                prefs.putString("ticket", ticket).putString("title", title).putLong("at", at).apply()
                schedule(context, at)
            }
        }
    }
}
