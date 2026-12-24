package ai.tejaura.phoneagent

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.UUID

data class ApiResult(
    val ok: Boolean,
    val code: String?,
    val body: JSONObject?,
    val error: String?,
)

class ApiClient(private val store: PairingStore) {
    fun pair(code: String, deviceName: String): ApiResult {
        val body = JSONObject()
            .put("code", code)
            .put("device_name", deviceName)
            .put("public_key", store.publicKeyPem())
        return request("POST", "/api/v1/phone/pair", body, signed = false)
    }

    fun reportHealth(): ApiResult {
        val body = JSONObject()
            .put("app_version", "1.0.0")
            .put("android_version", android.os.Build.VERSION.RELEASE)
            .put("accessibility_enabled", PhoneAccessibilityService.instance != null)
            .put("notification_access", PhoneNotificationListener.isConnected())
            .put("screenshot_capable", PhoneAccessibilityService.instance != null)
            .put("details", JSONObject().put("agent_running", true))
        return request("POST", "/api/v1/phone/device/health", body, signed = true)
    }

    fun nextAction(): ApiResult = request("GET", "/api/v1/phone/device/next", null, signed = true)

    fun reportResult(actionId: String, body: JSONObject): ApiResult =
        request("POST", "/api/v1/phone/device/actions/$actionId/result", body, signed = true)

    private fun request(
        method: String,
        path: String,
        body: JSONObject?,
        signed: Boolean,
    ): ApiResult {
        val base = store.serverUrl
        if (base.isBlank()) return ApiResult(false, "SERVER_NOT_CONFIGURED", null, "Server URL is not configured.")
        if (signed && store.deviceId.isBlank()) {
            return ApiResult(false, "DEVICE_NOT_PAIRED", null, "This phone is not paired.")
        }
        var connection: HttpURLConnection? = null
        return try {
            val url = URL(base + path)
            if (url.protocol != "https") {
                return ApiResult(false, "HTTPS_REQUIRED", null, "The control plane must use HTTPS.")
            }
            val conn = url.openConnection() as HttpURLConnection
            connection = conn
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            conn.setRequestProperty("Accept", "application/json")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
            if (signed) {
                val timestamp = Instant.now().toString()
                val nonce = UUID.randomUUID().toString()
                val signature = store.sign("$method\n$path\n$timestamp\n$nonce")
                conn.setRequestProperty(
                    "X-TEJAURA-DEVICE",
                    "${store.deviceId}:$timestamp:$nonce:$signature",
                )
            }
            if (body != null) {
                conn.outputStream.use { output ->
                    output.write(body.toString().toByteArray(Charsets.UTF_8))
                }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val parsed = if (text.isBlank()) null else JSONObject(text)
            val ok = status in 200..299
            ApiResult(
                ok = ok,
                code = parsed?.optString("code")?.takeIf { it.isNotBlank() },
                body = parsed,
                error = if (ok) null else parsed?.optString("error")?.takeIf { it.isNotBlank() } ?: "HTTP $status",
            )
        } catch (error: Exception) {
            ApiResult(false, "NETWORK_ERROR", null, error.message ?: error.javaClass.simpleName)
        } finally {
            connection?.disconnect()
        }
    }
}
