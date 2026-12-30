import type { PhoneActionInput, PhonePreview, PhoneRisk, PhoneRoutineStep } from "./phone-types.ts";

export const PHONE_ACTION_TYPES = [
  "open_app",
  "navigate_ui",
  "read_notification",
  "fill_form",
  "capture_screenshot",
  "run_routine",
] as const;

export const SAFE_ELIGIBLE_ACTIONS = new Set(["open_app", "read_notification"]);

export const DEFAULT_SAFE_ACTIONS: string[] = [];

const RISK: Record<string, PhoneRisk> = {
  open_app: "safe",
  read_notification: "safe",
  navigate_ui: "confirm",
  fill_form: "confirm",
  capture_screenshot: "confirm",
  run_routine: "confirm",
};

const FORBIDDEN_TEXT: Array<{ code: string; error: string; pattern: RegExp }> = [
  {
    code: "PHONE_OTP_FORBIDDEN",
    error: "OTP, SMS code, and authenticator actions are permanently forbidden.",
    pattern:
      /\b(otp|one[- ]?time (code|password)|verification code|sms code|2fa code|authenticator code|passcode)\b/i,
  },
  {
    code: "PHONE_BANKING_FORBIDDEN",
    error: "Banking actions are permanently forbidden.",
    pattern: /\b(bank(ing)?|wire transfer|routing number|iban|swift|account balance|statement)\b/i,
  },
  {
    code: "PHONE_PAYMENT_FORBIDDEN",
    error: "Payment and card actions are permanently forbidden.",
    pattern:
      /\b(pay|payment|checkout|credit card|debit card|cvv|card number|paypal|venmo|cash app|upi|stripe checkout)\b/i,
  },
  {
    code: "PHONE_PASSWORD_MANAGER_FORBIDDEN",
    error: "Password managers and credential vaults are permanently forbidden.",
    pattern:
      /\b(password manager|1password|bitwarden|lastpass|keepass|credential vault|seed phrase|recovery phrase|private key)\b/i,
  },
  {
    code: "PHONE_SENSITIVE_FIELD_FORBIDDEN",
    error:
      "PINs, card security codes, bank identifiers, and government identifiers are permanently forbidden.",
    pattern: /\b(pin(?:[_ -]?code)?|cvv|ssn|social security|iban|routing number|account number)\b/i,
  },
  {
    code: "PHONE_CONTACTS_FORBIDDEN",
    error: "Reading or exporting contacts is permanently forbidden.",
    pattern: /\b(contacts?|address book|phone book)\b/i,
  },
  {
    code: "PHONE_GALLERY_FORBIDDEN",
    error: "Reading or exporting the gallery is permanently forbidden.",
    pattern: /\b(gallery|photo library|camera roll)\b/i,
  },
  {
    code: "PHONE_SILENT_INSTALL_FORBIDDEN",
    error: "Silent installs and unknown-source installs are permanently forbidden.",
    pattern: /\b(silent install|install apk|unknown sources|package installer)\b/i,
  },
  {
    code: "PHONE_FINANCIAL_FORBIDDEN",
    error: "Financial transactions are permanently forbidden.",
    pattern: /\b(buy|sell|trade|send money|transfer funds|withdraw|deposit)\b/i,
  },
  {
    code: "PHONE_SECRET_MATERIAL_FORBIDDEN",
    error: "Secret material is permanently forbidden on the phone agent.",
    pattern:
      /(-----BEGIN [A-Z ]+PRIVATE KEY-----|\b(sk|pk|ghp|gho|github_pat|xox[baprs])_[a-zA-Z0-9_-]{12,}|\bAKIA[0-9A-Z]{16}\b)/,
  },
];

const FORBIDDEN_PACKAGE =
  /(bank|banking|paypal|venmo|cashapp|stripe|square|wallet|payment|finance|coinbase|binance|crypto\.|kraken|robinhood|revolut|chase\.|wellsfargo|hsbc|barclays|monzo|starling|1password|bitwarden|lastpass|keepass|password|authenticator|otp|\bsms\b|\bmms\b|messaging|contacts|gallery|photos|installer|packageinstaller)/i;

const SENSITIVE_FIELD =
  /(password|passcode|otp|one[- ]?time|pin(?:[_ -]?code)?\b|cvv|card|iban|routing|account[_ -]?number|ssn|social[_ -]?security|seed|recovery|private[_ -]?key|credential)/i;

const SENSITIVE_SCREEN =
  /(bank|payment|password|passcode|credential|otp|verification|wallet|card|checkout|transfer|pin(?:[_ -]?code)?\b|cvv|iban|routing|account[_ -]?number|ssn|social[_ -]?security|seed|recovery|private[_ -]?key)/i;

const SENSITIVE_TITLE =
  /(password|passcode|otp|pin(?:[_ -]?code)?\b|cvv|card|bank|payment|checkout|transfer|wallet|ssn|iban|routing number|account number|seed phrase|recovery phrase|private key)/i;

function stringValues(value: unknown, depth = 0): string[] {
  if (depth > 12) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => stringValues(item, depth + 1));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => [
      key,
      ...stringValues(item, depth + 1),
    ]);
  }
  return [];
}

function firstForbiddenText(...parts: unknown[]): { code: string; error: string } | null {
  const text = parts.flatMap((part) => stringValues(part)).join("\n");
  for (const rule of FORBIDDEN_TEXT) {
    if (rule.pattern.test(text)) return { code: rule.code, error: rule.error };
  }
  return null;
}

export function inspectPhoneResult(value: unknown): { code: string; error: string } | null {
  return firstForbiddenText(value);
}

export function isForbiddenPackage(appPackage: string | null | undefined): boolean {
  return typeof appPackage === "string" && FORBIDDEN_PACKAGE.test(appPackage);
}

function validatePackage(input: PhoneActionInput): { code: string; error: string } | null {
  const action = input.action_type;
  const appPackage = input.app_package ?? null;
  if (action === "read_notification" || action === "run_routine") {
    if (appPackage !== null && isForbiddenPackage(appPackage)) {
      return {
        code: "PHONE_PACKAGE_FORBIDDEN",
        error: "The requested app package is permanently forbidden.",
      };
    }
    return null;
  }
  if (!appPackage) {
    return {
      code: "PHONE_APP_PACKAGE_REQUIRED",
      error: "app_package is required for this action.",
    };
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(appPackage)) {
    return {
      code: "PHONE_APP_PACKAGE_INVALID",
      error: "app_package is not a valid Android package.",
    };
  }
  if (isForbiddenPackage(appPackage)) {
    return {
      code: "PHONE_PACKAGE_FORBIDDEN",
      error: "The requested app package is permanently forbidden.",
    };
  }
  return null;
}

function validateSensitiveFields(
  payload: Record<string, unknown>,
): { code: string; error: string } | null {
  const fields = payload.fields;
  if (Array.isArray(fields)) {
    for (const field of fields) {
      if (typeof field === "string" && SENSITIVE_FIELD.test(field)) {
        return {
          code: "PHONE_SENSITIVE_FIELD_FORBIDDEN",
          error: "Forms cannot contain passwords, OTPs, cards, bank details, or credentials.",
        };
      }
      if (typeof field === "object" && field !== null) {
        const name = (field as { name?: unknown }).name;
        if (typeof name === "string" && SENSITIVE_FIELD.test(name)) {
          return {
            code: "PHONE_SENSITIVE_FIELD_FORBIDDEN",
            error: "Forms cannot contain passwords, OTPs, cards, bank details, or credentials.",
          };
        }
      }
    }
  }
  return null;
}

export function buildPhonePreview(
  input: PhoneActionInput,
  safeActions: string[],
): { ok: true; preview: PhonePreview } | { ok: false; code: string; error: string } {
  if (!PHONE_ACTION_TYPES.includes(input.action_type)) {
    return { ok: false, code: "PHONE_ACTION_UNKNOWN", error: "Unknown phone action type." };
  }
  if (input.action_type === "run_routine") {
    return {
      ok: false,
      code: "PHONE_ROUTINE_ENDPOINT_REQUIRED",
      error: "Create and run routines through the routine endpoints.",
    };
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < 2 || title.length > 200) {
    return { ok: false, code: "PHONE_INVALID_ACTION", error: "title must be 2-200 characters." };
  }
  if (input.expires_in_ms !== undefined) {
    if (
      !Number.isFinite(input.expires_in_ms) ||
      input.expires_in_ms < 30_000 ||
      input.expires_in_ms > 60 * 60_000
    ) {
      return {
        ok: false,
        code: "PHONE_INVALID_EXPIRY",
        error: "expires_in_ms must be between 30 seconds and 1 hour.",
      };
    }
  }
  const payload =
    input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)
      ? input.payload
      : {};
  const packageError = validatePackage(input);
  if (packageError) return { ok: false, ...packageError };
  if (
    input.action_type === "read_notification" &&
    typeof payload.package === "string" &&
    isForbiddenPackage(payload.package)
  ) {
    return {
      ok: false,
      code: "PHONE_PACKAGE_FORBIDDEN",
      error: "The requested notification package is permanently forbidden.",
    };
  }

  if (input.action_type === "capture_screenshot") {
    if (payload.sensitive === true) {
      return {
        ok: false,
        code: "PHONE_SENSITIVE_SCREEN_FORBIDDEN",
        error: "Screenshots of sensitive screens are permanently forbidden.",
      };
    }
    const screenTitle = typeof payload.screen_title === "string" ? payload.screen_title : "";
    if (SENSITIVE_SCREEN.test(`${title} ${screenTitle}`)) {
      return {
        ok: false,
        code: "PHONE_SENSITIVE_SCREEN_FORBIDDEN",
        error: "Screenshots of sensitive screens are permanently forbidden.",
      };
    }
  }

  if (input.action_type === "fill_form") {
    const fieldError = validateSensitiveFields(payload);
    if (fieldError) return { ok: false, ...fieldError };
  }

  const forbidden = firstForbiddenText(title, input.app_package, payload);
  if (forbidden) return { ok: false, ...forbidden };
  if (SENSITIVE_TITLE.test(title)) {
    return {
      ok: false,
      code: "PHONE_SENSITIVE_FIELD_FORBIDDEN",
      error: "PINs, passwords, cards, and credentials are permanently forbidden.",
    };
  }

  const risk = RISK[input.action_type] ?? "confirm";
  const safeAllowed =
    SAFE_ELIGIBLE_ACTIONS.has(input.action_type) && safeActions.includes(input.action_type);
  const preview: PhonePreview = {
    text: `${title}${input.app_package ? ` in ${input.app_package}` : ""}`,
    app_package: input.app_package ?? null,
    steps: [title],
    screenshot_required: true,
    risk,
    requires_confirmation: !(risk === "safe" && safeAllowed),
    safe_action: risk === "safe" && safeAllowed,
  };
  return { ok: true, preview };
}

export function buildRoutinePreview(
  name: string,
  steps: PhoneRoutineStep[],
  safeActions: string[],
): { ok: true; preview: PhonePreview } | { ok: false; code: string; error: string } {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, code: "PHONE_ROUTINE_EMPTY", error: "A routine needs at least one step." };
  }
  if (steps.length > 20) {
    return {
      ok: false,
      code: "PHONE_ROUTINE_TOO_LARGE",
      error: "A routine can have at most 20 steps.",
    };
  }
  const stepLabels: string[] = [];
  for (const step of steps) {
    if (!step || typeof step !== "object") {
      return { ok: false, code: "PHONE_ROUTINE_STEP_INVALID", error: "Routine step is invalid." };
    }
    if ((step as { action_type?: string }).action_type === "run_routine") {
      return {
        ok: false,
        code: "PHONE_ROUTINE_NESTED",
        error: "Routines cannot contain nested routines.",
      };
    }
    const built = buildPhonePreview(
      {
        action_type: step.action_type,
        app_package: step.app_package ?? null,
        title: step.title,
        payload: step.payload,
      },
      safeActions,
    );
    if (!built.ok) {
      return { ...built, code: `PHONE_ROUTINE_STEP_${built.code}` };
    }
    stepLabels.push(built.preview.text.slice(0, 300));
  }
  const previewText = `Run routine "${name}": ${stepLabels.join(" → ")}`.slice(0, 2000);
  return {
    ok: true,
    preview: {
      text: previewText,
      app_package: null,
      steps: stepLabels,
      screenshot_required: true,
      risk: "confirm",
      requires_confirmation: true,
      safe_action: false,
    },
  };
}

export function validateScreenshotEvidence(input: {
  sha256?: unknown;
  storage_ref?: unknown;
  captured_at?: unknown;
}):
  | { ok: true; sha256: string; storage_ref: string; captured_at: string }
  | { ok: false; code: string; error: string } {
  const sha256 = typeof input.sha256 === "string" ? input.sha256.trim().toLowerCase() : "";
  const storageRef = typeof input.storage_ref === "string" ? input.storage_ref.trim() : "";
  const capturedAt = typeof input.captured_at === "string" ? input.captured_at.trim() : "";
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    return {
      ok: false,
      code: "PHONE_SCREENSHOT_EVIDENCE_INVALID",
      error: "screenshot.sha256 must be a 64-character hex digest.",
    };
  }
  if (
    storageRef.length < 2 ||
    storageRef.length > 500 ||
    storageRef.startsWith("/") ||
    storageRef.includes("..") ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(storageRef) ||
    /[\0\r\n]/.test(storageRef)
  ) {
    return {
      ok: false,
      code: "PHONE_SCREENSHOT_EVIDENCE_INVALID",
      error: "screenshot.storage_ref must be a safe relative reference.",
    };
  }
  if (!Number.isFinite(Date.parse(capturedAt))) {
    return {
      ok: false,
      code: "PHONE_SCREENSHOT_EVIDENCE_INVALID",
      error: "screenshot.captured_at must be a valid timestamp.",
    };
  }
  return { ok: true, sha256, storage_ref: storageRef, captured_at: capturedAt };
}
