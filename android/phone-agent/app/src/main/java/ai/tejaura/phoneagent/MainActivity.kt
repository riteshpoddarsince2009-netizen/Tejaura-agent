package ai.tejaura.phoneagent

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var store: PairingStore
    private lateinit var statusText: TextView
    private lateinit var previewText: TextView
    private lateinit var serverInput: EditText
    private lateinit var codeInput: EditText
    private lateinit var nameInput: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = PairingStore(this)
        requestNotificationPermission()
        setContentView(buildUi())
        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun buildUi(): ScrollView {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        root.addView(title("TEJAURA Phone Agent"))
        root.addView(
            text(
                "This app is a device, not the worker. It executes only actions the owner has " +
                    "approved in the control plane. It cannot touch money, OTPs, passwords, " +
                    "SMS, contacts, the gallery, or banking apps.",
            ),
        )
        statusText = text("Status: not paired")
        root.addView(statusText)

        root.addView(label("Control plane HTTPS URL"))
        serverInput = inputField("https://your-control-plane.example", InputType.TYPE_TEXT_VARIATION_URI)
        root.addView(serverInput)

        root.addView(label("One-time pairing code"))
        codeInput = inputField("Paste the owner-generated code", InputType.TYPE_CLASS_TEXT)
        root.addView(codeInput)

        root.addView(label("Device name"))
        nameInput = inputField("Owner Pixel", InputType.TYPE_CLASS_TEXT)
        root.addView(nameInput)

        root.addView(
            button("Pair this phone") {
                pairPhone()
            },
        )

        root.addView(
            button("Open accessibility settings") {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            },
        )
        root.addView(
            button("Open notification access settings") {
                val intent = Intent("android.settings.NOTIFICATION_LISTENER_SETTINGS")
                try {
                    startActivity(intent)
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            },
        )

        root.addView(
            button("Start agent") {
                startAgent()
            },
        )
        root.addView(
            button("Stop agent") {
                stopAgent()
            },
        )
        root.addView(
            button("Forget this phone") {
                stopAgent()
                store.forgetDevice()
                refreshStatus()
                toast("Device pairing removed from this phone.")
            },
        )

        root.addView(label("Latest action preview"))
        previewText = text("No action preview yet.")
        previewText.setTextIsSelectable(true)
        root.addView(previewText)

        return ScrollView(this).apply { addView(root) }
    }

    private fun pairPhone() {
        val serverUrl = serverInput.text.toString().trim()
        val code = codeInput.text.toString().trim()
        val name = nameInput.text.toString().trim().ifBlank { "Owner phone" }
        if (!serverUrl.startsWith("https://")) {
            toast("Use an HTTPS control-plane URL.")
            return
        }
        if (code.isBlank()) {
            toast("Paste the one-time pairing code.")
            return
        }
        store.serverUrl = serverUrl
        toast("Pairing...")
        Thread {
            val result = ApiClient(store).pair(code, name)
            runOnUiThread {
                if (!result.ok) {
                    toast(result.error ?: result.code ?: "Pairing failed.")
                    return@runOnUiThread
                }
                val deviceId = result.body
                    ?.optJSONObject("data")
                    ?.optJSONObject("device")
                    ?.optString("device_id")
                    .orEmpty()
                if (deviceId.isBlank()) {
                    toast("Pairing response did not include a device id.")
                    return@runOnUiThread
                }
                store.deviceId = deviceId
                codeInput.setText("")
                startAgent()
                refreshStatus()
                toast("Paired. Grant accessibility and notification access, then start the agent.")
            }
        }.start()
    }

    private fun startAgent() {
        if (!store.isPaired()) {
            toast("Pair this phone first.")
            return
        }
        store.agentEnabled = true
        val intent = Intent(this, PhoneAgentService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
        toast("Phone agent started.")
        refreshStatus()
    }

    private fun stopAgent() {
        store.agentEnabled = false
        stopService(Intent(this, PhoneAgentService::class.java))
        refreshStatus()
    }

    private fun refreshStatus() {
        if (!::statusText.isInitialized) return
        val accessibility = PhoneAccessibilityService.instance != null
        val notificationAccess = PhoneNotificationListener.isConnected()
        statusText.text = buildString {
            append(if (store.isPaired()) "Status: paired" else "Status: not paired")
            append(" · accessibility: ")
            append(if (accessibility) "on" else "off")
            append(" · notification access: ")
            append(if (notificationAccess) "on" else "off")
            if (store.deviceId.isNotBlank()) {
                append("\nDevice: ")
                append(store.deviceId)
            }
        }
        previewText.text = store.latestPreview.ifBlank { "No action preview yet." }
    }

    private fun requestNotificationPermission() {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41)
        }
    }

    private fun title(value: String): TextView = TextView(this).apply {
        text = value
        textSize = 22f
        setPadding(0, 0, 0, dp(8))
    }

    private fun text(value: String): TextView = TextView(this).apply {
        text = value
        textSize = 14f
        setPadding(0, dp(4), 0, dp(8))
    }

    private fun label(value: String): TextView = TextView(this).apply {
        text = value
        textSize = 12f
        setPadding(0, dp(12), 0, dp(4))
    }

    private fun inputField(hint: String, inputType: Int): EditText = EditText(this).apply {
        this.hint = hint
        this.inputType = inputType
        minHeight = dp(48)
    }

    private fun button(label: String, action: () -> Unit): Button = Button(this).apply {
        text = label
        minHeight = dp(48)
        setOnClickListener { action() }
    }

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()
}
