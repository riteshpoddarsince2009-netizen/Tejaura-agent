package ai.tejaura.phoneagent

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature

/**
 * The private key never leaves Android Keystore. The control plane receives
 * only the public key and verifies a signature on every device request.
 */
class PairingStore(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    fun ensureKeyPair(): KeyPair {
        if (!keyStore.containsAlias(KEY_ALIAS)) {
            val generator = KeyPairGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_RSA,
                ANDROID_KEYSTORE,
            )
            generator.initialize(
                KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
                )
                    .setKeySize(2048)
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                    .build(),
            )
            generator.generateKeyPair()
        }
        val entry = keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.PrivateKeyEntry
            ?: error("Android Keystore did not return a private key entry.")
        return KeyPair(entry.certificate.publicKey, entry.privateKey)
    }

    fun publicKeyPem(): String {
        val encoded = ensureKeyPair().public.encoded
        val base64 = Base64.encodeToString(encoded, Base64.NO_WRAP)
        val wrapped = base64.chunked(64).joinToString("\n")
        return "-----BEGIN PUBLIC KEY-----\n$wrapped\n-----END PUBLIC KEY-----\n"
    }

    fun sign(payload: String): String {
        val signature = Signature.getInstance("SHA256withRSA")
        signature.initSign(ensureKeyPair().private)
        signature.update(payload.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(signature.sign(), Base64.NO_WRAP)
    }

    var serverUrl: String
        get() = prefs.getString(KEY_SERVER_URL, "") ?: ""
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value.trim().trimEnd('/')).apply()

    var deviceId: String
        get() = prefs.getString(KEY_DEVICE_ID, "") ?: ""
        set(value) = prefs.edit().putString(KEY_DEVICE_ID, value).apply()

    var agentEnabled: Boolean
        get() = prefs.getBoolean(KEY_AGENT_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_AGENT_ENABLED, value).apply()

    var latestPreview: String
        get() = prefs.getString(KEY_LATEST_PREVIEW, "") ?: ""
        set(value) = prefs.edit().putString(KEY_LATEST_PREVIEW, value).apply()

    fun isPaired(): Boolean = serverUrl.isNotBlank() && deviceId.isNotBlank()

    fun forgetDevice() {
        prefs.edit()
            .remove(KEY_SERVER_URL)
            .remove(KEY_DEVICE_ID)
            .remove(KEY_LATEST_PREVIEW)
            .apply()
        runCatching {
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS)
        }
    }

    companion object {
        private const val PREFS = "tejaura_phone_agent"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "tejaura_phone_agent_signing_key"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_AGENT_ENABLED = "agent_enabled"
        private const val KEY_LATEST_PREVIEW = "latest_preview"
    }
}
