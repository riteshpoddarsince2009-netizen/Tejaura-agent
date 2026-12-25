package ai.tejaura.phoneagent

/**
 * On-device mirror of the control-plane policy. The backend is authoritative,
 * but the app refuses forbidden actions too so a compromised or stale server
 * response cannot turn the phone into a bank, SMS, or credential reader.
 */
object PhonePolicy {
    private val allowedActions = setOf(
        "open_app",
        "navigate_ui",
        "read_notification",
        "fill_form",
        "capture_screenshot",
        "run_routine",
    )

    private val forbiddenActions = setOf(
        "read_sms",
        "receive_sms",
        "read_otp",
        "authenticator",
        "banking",
        "payment",
        "financial_transaction",
        "read_contacts",
        "read_gallery",
        "read_photos",
        "credential_access",
        "password_manager",
        "silent_install",
    )

    private val forbiddenPackage = Regex(
        "(bank|banking|paypal|venmo|cashapp|stripe|square|wallet|payment|finance|coinbase|binance|" +
            "crypto\\.|kraken|robinhood|revolut|chase\\.|wellsfargo|hsbc|barclays|monzo|starling|" +
            "1password|bitwarden|lastpass|keepass|password|authenticator|otp|" +
            "\\bsms\\b|\\bmms\\b|messaging|contacts|gallery|photos|installer|packageinstaller)",
        RegexOption.IGNORE_CASE,
    )

    private val forbiddenText = Regex(
        "(\\botp\\b|one[- ]?time (code|password)|verification code|sms code|2fa code|" +
            "authenticator code|passcode|\\bbank(ing)?\\b|wire transfer|routing number|" +
            "\\biban\\b|\\bswift\\b|account balance|statement|\\bpay\\b|payment|checkout|credit card|" +
            "debit card|cvv|card number|paypal|venmo|cash app|\\bupi\\b|stripe checkout|" +
            "password manager|1password|bitwarden|lastpass|keepass|credential vault|" +
            "seed phrase|recovery phrase|private key|\\bcontacts?\\b|address book|" +
            "phone book|gallery|photo library|camera roll|silent install|install apk|" +
            "unknown sources|package installer|\\bbuy\\b|\\bsell\\b|\\btrade\\b|send money|" +
            "transfer funds|withdraw|deposit)",
        RegexOption.IGNORE_CASE,
    )

    private val secretMaterial = Regex(
        "(-----BEGIN [A-Z ]+PRIVATE KEY-----|\\b(sk|pk|ghp|gho|github_pat|xox[baprs])_[a-zA-Z0-9_-]{12,}|\\bAKIA[0-9A-Z]{16}\\b)",
    )

    private val sensitiveScreen = Regex(
        "(bank|payment|password|passcode|credential|otp|verification|wallet|card|checkout|transfer|" +
            "pin(?:[_ -]?code)?\\b|cvv|iban|routing|account[_ -]?number|ssn|social[_ -]?security|" +
            "seed|recovery|private[_ -]?key)",
        RegexOption.IGNORE_CASE,
    )

    private val sensitiveTitle = Regex(
        "(password|passcode|otp|pin(?:[_ -]?code)?\\b|cvv|card|bank|payment|checkout|transfer|wallet|" +
            "ssn|iban|routing number|account number|" +
            "seed phrase|recovery phrase|private key)",
        RegexOption.IGNORE_CASE,
    )

    private val sensitiveField = Regex(
        "(password|passcode|otp|one[- ]?time|pin(?:[_ -]?code)?\\b|cvv|card|iban|routing|" +
            "account[_ -]?number|ssn|social[_ -]?security|seed|recovery|private[_ -]?key|credential)",
        RegexOption.IGNORE_CASE,
    )

    fun rejectionReason(
        actionType: String,
        appPackage: String?,
        title: String,
        payloadText: String,
    ): String? {
        if (actionType in forbiddenActions) return "PHONE_ACTION_FORBIDDEN"
        if (actionType !in allowedActions) return "PHONE_ACTION_UNKNOWN"
        if (appPackage != null && isForbiddenPackage(appPackage)) return "PHONE_PACKAGE_FORBIDDEN"
        if (
            actionType != "read_notification" &&
            actionType != "run_routine" &&
            appPackage.isNullOrBlank()
        ) {
            return "PHONE_APP_PACKAGE_REQUIRED"
        }
        val text = "$title\n${appPackage.orEmpty()}\n$payloadText"
        if (secretMaterial.containsMatchIn(text)) return "PHONE_SECRET_MATERIAL_FORBIDDEN"
        if (forbiddenText.containsMatchIn(text)) return "PHONE_FORBIDDEN_ACTION"
        if (actionType == "fill_form" && sensitiveField.containsMatchIn(payloadText)) {
            return "PHONE_SENSITIVE_FIELD_FORBIDDEN"
        }
        if (actionType == "capture_screenshot") {
            if (Regex("\"sensitive\"\\s*:\\s*true").containsMatchIn(payloadText)) {
                return "PHONE_SENSITIVE_SCREEN_FORBIDDEN"
            }
            val screenTitle = Regex("\"screen_title\"\\s*:\\s*\"([^\"]*)\"")
                .find(payloadText)?.groupValues?.getOrNull(1).orEmpty()
            if (sensitiveScreen.containsMatchIn("$title $screenTitle")) {
                return "PHONE_SENSITIVE_SCREEN_FORBIDDEN"
            }
        }
        if (sensitiveTitle.containsMatchIn(text)) return "PHONE_SENSITIVE_FIELD_FORBIDDEN"
        return null
    }

    fun isForbiddenPackage(appPackage: String): Boolean =
        forbiddenPackage.containsMatchIn(appPackage)

    fun containsSensitiveText(text: String): Boolean =
        forbiddenText.containsMatchIn(text) ||
            secretMaterial.containsMatchIn(text) ||
            sensitiveScreen.containsMatchIn(text)
}
