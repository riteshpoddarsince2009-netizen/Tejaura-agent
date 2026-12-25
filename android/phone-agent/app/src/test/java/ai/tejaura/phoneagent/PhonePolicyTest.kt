package ai.tejaura.phoneagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhonePolicyTest {
    @Test
    fun rejectsForbiddenActionTypes() {
        assertEquals(
            "PHONE_ACTION_FORBIDDEN",
            PhonePolicy.rejectionReason("read_sms", "com.example.app", "Read SMS", "{}"),
        )
        assertEquals(
            "PHONE_ACTION_UNKNOWN",
            PhonePolicy.rejectionReason("run_shell", "com.example.app", "Run shell", "{}"),
        )
    }

    @Test
    fun rejectsBankingAndCredentialPackages() {
        assertEquals(
            "PHONE_PACKAGE_FORBIDDEN",
            PhonePolicy.rejectionReason("open_app", "com.example.bank", "Open app", "{}"),
        )
        assertEquals(
            "PHONE_PACKAGE_FORBIDDEN",
            PhonePolicy.rejectionReason("open_app", "com.onepassword", "Open app", "{}"),
        )
    }

    @Test
    fun rejectsOtpAndSensitiveText() {
        assertEquals(
            "PHONE_FORBIDDEN_ACTION",
            PhonePolicy.rejectionReason(
                "read_notification",
                "com.example.chat",
                "Read the OTP code",
                "{}",
            ),
        )
        assertTrue(PhonePolicy.containsSensitiveText("Your verification code is 123456"))
        assertFalse(PhonePolicy.containsSensitiveText("Your order shipped today"))
    }

    @Test
    fun rejectsSensitiveScreensAndFinancialActions() {
        assertEquals(
            "PHONE_SENSITIVE_SCREEN_FORBIDDEN",
            PhonePolicy.rejectionReason(
                "capture_screenshot",
                "com.example.notes",
                "Password settings",
                "{}",
            ),
        )
        assertEquals(
            "PHONE_FORBIDDEN_ACTION",
            PhonePolicy.rejectionReason(
                "navigate_ui",
                "com.example.store",
                "Buy this item",
                "{}",
            ),
        )
    }

    @Test
    fun rejectsSensitiveFormFields() {
        assertEquals(
            "PHONE_SENSITIVE_FIELD_FORBIDDEN",
            PhonePolicy.rejectionReason(
                "fill_form",
                "com.example.notes",
                "Fill the form",
                "{\"fields\":[{\"name\":\"password\",\"value\":\"x\"}]}",
            ),
        )
    }

    @Test
    fun allowsRoutineWork() {
        assertNull(
            PhonePolicy.rejectionReason(
                "open_app",
                "com.example.store",
                "Open the store app",
                "{}",
            ),
        )
        assertNull(
            PhonePolicy.rejectionReason(
                "read_notification",
                "com.example.store",
                "Read order notification",
                "{}",
            ),
        )
    }
}
