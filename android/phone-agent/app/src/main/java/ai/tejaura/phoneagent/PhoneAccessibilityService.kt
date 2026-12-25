package ai.tejaura.phoneagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.accessibilityservice.AccessibilityService.GestureResultCallback
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

class PhoneAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() {
        instance = this
        Log.i(TAG, "Accessibility service connected")
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    fun launchPackage(packageName: String): Boolean {
        val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        startActivity(intent)
        return true
    }

    fun tap(selector: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val node = findNode(root) { candidate ->
            candidate.text?.toString() == selector ||
                candidate.contentDescription?.toString() == selector ||
                candidate.viewIdResourceName?.endsWith(selector) == true
        } ?: return false
        var clickable: AccessibilityNodeInfo? = node
        repeat(6) {
            val current = clickable ?: return tapCoordinates(node)
            if (current.isClickable) {
                if (current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
                return tapCoordinates(node)
            }
            clickable = current.parent
        }
        return tapCoordinates(node)
    }

    private fun tapCoordinates(node: AccessibilityNodeInfo): Boolean {
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        if (bounds.isEmpty) return false
        val path = Path().apply {
            moveTo(bounds.exactCenterX(), bounds.exactCenterY())
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 80))
            .build()
        val latch = CountDownLatch(1)
        val completed = AtomicBoolean(false)
        Handler(Looper.getMainLooper()).post {
            dispatchGesture(
                gesture,
                object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        completed.set(true)
                        latch.countDown()
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        latch.countDown()
                    }
                },
                null,
            )
        }
        latch.await(2, TimeUnit.SECONDS)
        return completed.get()
    }

    fun fillFields(fields: List<Pair<String, String>>): Boolean {
        val root = rootInActiveWindow ?: return false
        val targets = fields.map { (name, value) ->
            val node = findNode(root) { candidate ->
                candidate.isEditable &&
                    (
                        candidate.text?.toString() == name ||
                            candidate.hintText?.toString() == name ||
                            candidate.contentDescription?.toString() == name ||
                            candidate.viewIdResourceName?.endsWith(name) == true
                        )
            } ?: return false
            node to value
        }
        for ((node, value) in targets) {
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
            }
            if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return false
        }
        return targets.isNotEmpty()
    }

    fun currentPackage(): String? = rootInActiveWindow?.packageName?.toString()

    fun screenIsSensitive(): Boolean = PhonePolicy.containsSensitiveText(visibleText())

    private fun visibleText(): String {
        val root = rootInActiveWindow ?: return ""
        val builder = StringBuilder()
        collectText(root, builder, 0)
        return builder.toString()
    }

    private fun collectText(node: AccessibilityNodeInfo, builder: StringBuilder, depth: Int) {
        if (depth > 24 || builder.length > 4_000) return
        node.text?.toString()?.let { builder.append(it).append('\n') }
        node.contentDescription?.toString()?.let { builder.append(it).append('\n') }
        for (index in 0 until node.childCount) {
            val child = node.getChild(index) ?: continue
            collectText(child, builder, depth + 1)
        }
    }

    fun screenshot(actionId: String): JSONObject? {
        val latch = CountDownLatch(1)
        val result = AtomicReference<JSONObject?>(null)
        Handler(Looper.getMainLooper()).post {
            takeScreenshot(
                Display.DEFAULT_DISPLAY,
                mainExecutor,
                object : TakeScreenshotCallback {
                    override fun onSuccess(screenshot: ScreenshotResult) {
                        try {
                            val bitmap = Bitmap.wrapHardwareBuffer(
                                screenshot.hardwareBuffer,
                                screenshot.colorSpace,
                            )
                            if (bitmap == null) {
                                Log.w(TAG, "Screenshot buffer could not be wrapped")
                            } else {
                                result.set(saveScreenshot(actionId, bitmap))
                            }
                        } catch (error: Exception) {
                            Log.w(TAG, "Screenshot failed: ${error.javaClass.simpleName}")
                        } finally {
                            screenshot.hardwareBuffer.close()
                            latch.countDown()
                        }
                    }

                    override fun onFailure(errorCode: Int) {
                        Log.w(TAG, "Screenshot failed with code $errorCode")
                        latch.countDown()
                    }
                },
            )
        }
        latch.await(8, TimeUnit.SECONDS)
        return result.get()
    }

    private fun saveScreenshot(actionId: String, bitmap: Bitmap): JSONObject? {
        val directory = File(filesDir, "phone-evidence").apply { mkdirs() }
        val file = File(directory, "${actionId.replace(Regex("[^a-zA-Z0-9_-]"), "_")}.png")
        val software = bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: return null
        FileOutputStream(file).use { output ->
            if (!software.compress(Bitmap.CompressFormat.PNG, 100, output)) return null
        }
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        val sha256 = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return JSONObject()
            .put("sha256", sha256)
            .put("storage_ref", "phone-evidence/${file.name}")
            .put("captured_at", Instant.now().toString())
    }

    private fun findNode(
        node: AccessibilityNodeInfo,
        predicate: (AccessibilityNodeInfo) -> Boolean,
        depth: Int = 0,
    ): AccessibilityNodeInfo? {
        if (depth > 24) return null
        if (predicate(node)) return node
        for (index in 0 until node.childCount) {
            val child = node.getChild(index) ?: continue
            val match = findNode(child, predicate, depth + 1)
            if (match != null) return match
        }
        return null
    }

    companion object {
        private const val TAG = "TejauraPhoneAgent"

        @Volatile
        var instance: PhoneAccessibilityService? = null
            private set
    }
}
