package ai.tejaura.phoneagent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class PhoneAgentService : Service() {
    private lateinit var store: PairingStore
    private lateinit var api: ApiClient
    private val running = AtomicBoolean(false)
    private var executor: ScheduledExecutorService? = null
    private var lastHealthAt = 0L

    override fun onCreate() {
        super.onCreate()
        store = PairingStore(this)
        api = ApiClient(store)
        createNotificationChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            store.agentEnabled = false
            stopSelf()
            return START_NOT_STICKY
        }
        startForegroundCompat()
        if (!store.isPaired() || !store.agentEnabled) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (running.compareAndSet(false, true)) {
            executor = Executors.newSingleThreadScheduledExecutor().also { scheduled ->
                scheduled.scheduleWithFixedDelay(::pollSafely, 0, 15, TimeUnit.SECONDS)
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running.set(false)
        executor?.shutdownNow()
        executor = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun pollSafely() {
        try {
            poll()
        } catch (error: Exception) {
            Log.w(TAG, "Phone agent poll failed: ${error.javaClass.simpleName}")
        }
    }

    private fun poll() {
        if (!store.isPaired() || !store.agentEnabled) return
        val now = System.currentTimeMillis()
        if (now - lastHealthAt > 5 * 60_000L) {
            val health = api.reportHealth()
            if (health.ok) lastHealthAt = now
        }
        val response = api.nextAction()
        if (!response.ok) return
        val action = response.body?.optJSONObject("data")?.optJSONObject("action") ?: return
        execute(action)
    }

    private fun execute(action: JSONObject) {
        val actionId = action.optString("action_id")
        if (!actionId.matches(Regex("^[A-Za-z0-9_-]{4,120}$"))) return
        val actionType = action.optString("action_type")
        val title = action.optString("title")
        val appPackage = action.optString("app_package").takeIf { it.isNotBlank() }
        val payload = action.optJSONObject("payload") ?: JSONObject()
        val preview = action.optJSONObject("preview")?.optString("text")?.takeIf { it.isNotBlank() } ?: title
        val rejection = PhonePolicy.rejectionReason(actionType, appPackage, title, payload.toString())
        if (rejection != null) {
            reportFailure(actionId, rejection, captureScreenshot = false)
            return
        }
        store.latestPreview = preview
        try {
            showPreviewNotification(title, preview)
        } catch (error: Exception) {
            Log.w(TAG, "Preview notification failed: ${error.javaClass.simpleName}")
        }
        val accessibility = PhoneAccessibilityService.instance
        if (accessibility == null) {
            reportFailure(actionId, "ACCESSIBILITY_UNAVAILABLE")
            return
        }
        try {
            val result = executeAction(accessibility, actionType, appPackage, title, payload)
            if (result == null) {
                reportFailure(actionId, "ACTION_FAILED", captureScreenshot = !accessibility.screenIsSensitive())
                return
            }
            if (accessibility.screenIsSensitive()) {
                reportFailure(actionId, "PHONE_SENSITIVE_SCREEN_FORBIDDEN", captureScreenshot = false)
                return
            }
            val screenshot = accessibility.screenshot(actionId)
            if (screenshot == null) {
                reportFailure(actionId, "SCREENSHOT_UNAVAILABLE", captureScreenshot = false)
                return
            }
            val body = JSONObject()
                .put("status", "completed")
                .put("result", result)
                .put("screenshot", screenshot)
            api.reportResult(actionId, body)
        } catch (error: PolicyViolation) {
            reportFailure(actionId, error.code, captureScreenshot = false)
        } catch (error: Exception) {
            Log.w(TAG, "Action $actionId failed: ${error.javaClass.simpleName}")
            reportFailure(actionId, "ACTION_EXCEPTION", captureScreenshot = !accessibility.screenIsSensitive())
        }
    }

    private fun executeAction(
        accessibility: PhoneAccessibilityService,
        actionType: String,
        appPackage: String?,
        title: String,
        payload: JSONObject,
    ): JSONObject? {
        when (actionType) {
            "open_app" -> {
                if (appPackage == null || !accessibility.launchPackage(appPackage)) return null
                Thread.sleep(1_500)
            }
            "navigate_ui" -> {
                if (accessibility.screenIsSensitive()) {
                    throw PolicyViolation("PHONE_SENSITIVE_SCREEN_FORBIDDEN")
                }
                val selector = payload.optString("selector").ifBlank { payload.optString("text") }
                if (selector.isBlank() || !accessibility.tap(selector)) return null
                Thread.sleep(800)
            }
            "read_notification" -> {
                val target = appPackage ?: payload.optString("package")
                if (target.isBlank()) throw PolicyViolation("PHONE_NOTIFICATION_TARGET_REQUIRED")
                if (PhonePolicy.isForbiddenPackage(target)) {
                    throw PolicyViolation("PHONE_PACKAGE_FORBIDDEN")
                }
                val text = PhoneNotificationListener.latestFor(target) ?: return null
                if (PhonePolicy.containsSensitiveText(text)) {
                    throw PolicyViolation("PHONE_OTP_FORBIDDEN")
                }
                return JSONObject()
                    .put("action_type", actionType)
                    .put("package", target)
                    .put("notification_text", text)
            }
            "fill_form" -> {
                if (accessibility.screenIsSensitive()) {
                    throw PolicyViolation("PHONE_SENSITIVE_SCREEN_FORBIDDEN")
                }
                val fields = payload.optJSONArray("fields") ?: JSONArray()
                val values = mutableListOf<Pair<String, String>>()
                for (index in 0 until fields.length()) {
                    val field = fields.optJSONObject(index) ?: continue
                    val name = field.optString("name")
                    val value = field.optString("value")
                    if (name.isNotBlank()) values.add(name to value)
                }
                if (values.isEmpty() || !accessibility.fillFields(values)) return null
                Thread.sleep(500)
            }
            "capture_screenshot" -> {
                if (accessibility.screenIsSensitive()) {
                    throw PolicyViolation("PHONE_SENSITIVE_SCREEN_FORBIDDEN")
                }
            }
            "run_routine" -> {
                val steps = payload.optJSONArray("steps") ?: return null
                if (steps.length() == 0) return null
                if (steps.length() > 20) throw PolicyViolation("PHONE_ROUTINE_TOO_LARGE")
                for (index in 0 until steps.length()) {
                    val step = steps.optJSONObject(index) ?: return null
                    val stepType = step.optString("action_type")
                    val stepPackage = step.optString("app_package").takeIf { it.isNotBlank() }
                    val stepTitle = step.optString("title")
                    val stepPayload = step.optJSONObject("payload") ?: JSONObject()
                    if (stepType == "run_routine") throw PolicyViolation("PHONE_ROUTINE_NESTED")
                    val rejection = PhonePolicy.rejectionReason(
                        stepType,
                        stepPackage,
                        stepTitle,
                        stepPayload.toString(),
                    )
                    if (rejection != null) throw PolicyViolation(rejection)
                    executeAction(accessibility, stepType, stepPackage, stepTitle, stepPayload)
                        ?: return null
                }
            }
            else -> return null
        }
        return JSONObject()
            .put("action_type", actionType)
            .put("title", title)
            .put("executed", true)
    }

    private fun reportFailure(actionId: String, code: String, captureScreenshot: Boolean = true) {
        val body = JSONObject()
            .put("status", "failed")
            .put("failure_code", code)
        if (captureScreenshot) {
            val screenshot = PhoneAccessibilityService.instance?.screenshot(actionId)
            if (screenshot != null) body.put("screenshot", screenshot)
        }
        api.reportResult(actionId, body)
    }

    private fun startForegroundCompat() {
        val notification = Notification.Builder(this, CHANNEL_AGENT)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("TEJAURA phone agent")
            .setContentText("Waiting for owner-approved actions")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                AGENT_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(AGENT_NOTIFICATION_ID, notification)
        }
    }

    private fun showPreviewNotification(title: String, preview: String) {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = Notification.Builder(this, CHANNEL_PREVIEW)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle(title.ifBlank { "TEJAURA action" })
            .setContentText(preview)
            .setStyle(Notification.BigTextStyle().bigText(preview))
            .setContentIntent(open)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .build()
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(PREVIEW_NOTIFICATION_ID, notification)
    }

    private fun createNotificationChannels() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_AGENT,
                "Phone agent status",
                NotificationManager.IMPORTANCE_LOW,
            ),
        )
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_PREVIEW,
                "Action previews",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Shows the owner-approved action immediately before it runs."
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            },
        )
    }

    private class PolicyViolation(val code: String) : Exception(code)

    companion object {
        const val ACTION_STOP = "ai.tejaura.phoneagent.STOP"
        private const val TAG = "TejauraPhoneAgent"
        private const val CHANNEL_AGENT = "tejaura_phone_agent"
        private const val CHANNEL_PREVIEW = "tejaura_action_preview"
        private const val AGENT_NOTIFICATION_ID = 1901
        private const val PREVIEW_NOTIFICATION_ID = 1902
    }
}
