package ai.tejaura.phoneagent

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.ConcurrentHashMap

/**
 * Keeps only the most recent non-sensitive notification text in memory. It is
 * never persisted, never exported, and notification sources that look like
 * SMS, banking, payments, or credential apps are ignored entirely.
 */
class PhoneNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() {
        connected = true
    }

    override fun onListenerDisconnected() {
        connected = false
        latest.clear()
    }

    override fun onNotificationPosted(notification: StatusBarNotification?) {
        val packageName = notification?.packageName ?: return
        if (PhonePolicy.isForbiddenPackage(packageName)) return
        val extras = notification.notification?.extras ?: return
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (text.isBlank() || PhonePolicy.containsSensitiveText(text)) return
        latest[packageName] = text.take(1_000)
    }

    override fun onNotificationRemoved(notification: StatusBarNotification?) {
        val packageName = notification?.packageName ?: return
        latest.remove(packageName)
    }

    companion object {
        private val latest = ConcurrentHashMap<String, String>()

        @Volatile
        private var connected = false

        fun isConnected(): Boolean = connected

        fun latestFor(packageName: String): String? = latest[packageName]
    }
}
