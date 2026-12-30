export const SENSITIVE_DATA_CATEGORIES = [
  "email",
  "phone",
  "upi_id",
  "bank_account",
  "ifsc",
  "card_number",
  "cvv",
  "upi_pin",
  "aadhaar",
  "pan",
  "credential",
  "address",
  "date_of_birth",
] as const;

export type SensitiveDataCategory = (typeof SENSITIVE_DATA_CATEGORIES)[number];

export interface SensitiveDataInspection {
  blocked: boolean;
  categories: SensitiveDataCategory[];
  redacted_text: string;
}

interface PatternRule {
  category: SensitiveDataCategory;
  source: string;
  flags?: string;
  validate?: (match: string) => boolean;
}

const UPI_HANDLES =
  "okaxis|oksbi|okhdfcbank|okicici|ybl|paytm|apl|ibl|axl|upi|sbi|hdfc|icici|axis|kotak|airtel|jio|federal|idfc|barodampay|pnb|mahb|cnrb|uco|yes|indus|rbl|dbs";

const RULES: PatternRule[] = [
  {
    category: "credential",
    source:
      "(?:password|passphrase|passwd|pwd|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key)\\s*[:=]\\s*\\S+",
    flags: "gi",
  },
  {
    category: "upi_id",
    source: `\\b[a-z0-9][a-z0-9._-]{1,80}@(?:${UPI_HANDLES})\\b`,
    flags: "gi",
  },
  {
    category: "email",
    source: "\\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}\\b",
    flags: "gi",
  },
  {
    category: "ifsc",
    source: "\\b[A-Z]{4}0[A-Z0-9]{6}\\b",
    flags: "g",
  },
  {
    category: "pan",
    source: "\\b[A-Z]{5}[0-9]{4}[A-Z]\\b",
    flags: "g",
  },
  {
    category: "cvv",
    source: "\\b(?:cvv|cvc|cvv2)\\s*[:=-]?\\s*\\d{3,4}\\b",
    flags: "gi",
  },
  {
    category: "upi_pin",
    source: "\\b(?:upi\\s*pin|mpin|atm\\s*pin)\\s*[:=-]?\\s*\\d{4,6}\\b",
    flags: "gi",
  },
  {
    category: "bank_account",
    source:
      "\\b(?:bank\\s*)?(?:account|a/c|acct)(?:\\s*(?:no|number|#))?\\s*[:=-]?\\s*\\d{9,18}\\b",
    flags: "gi",
  },
  {
    category: "address",
    source: "(?:^|\\n)\\s*(?:address|residence|ghar\\s*ka\\s*pata)\\s*[:=-]\\s*[^\\n]{10,200}",
    flags: "gi",
  },
  {
    category: "date_of_birth",
    source:
      "\\b(?:dob|date\\s*of\\s*birth|birth\\s*date|janm\\s*tithi)\\s*[:=-]?\\s*\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}\\b",
    flags: "gi",
  },
  {
    category: "card_number",
    source: "\\b(?:\\d[ -]?){13,19}\\b",
    flags: "g",
    validate: (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length < 13 || digits.length > 19) return false;
      let sum = 0;
      let double = false;
      for (let index = digits.length - 1; index >= 0; index -= 1) {
        let digit = Number(digits[index]);
        if (double) {
          digit *= 2;
          if (digit > 9) digit -= 9;
        }
        sum += digit;
        double = !double;
      }
      return sum % 10 === 0;
    },
  },
  {
    category: "phone",
    source: "(?:\\+?91[\\s-]?)?\\b[6-9]\\d{9}\\b",
    flags: "g",
  },
  {
    category: "aadhaar",
    source: "(?<!\\d)[2-9]\\d{3}[\\s-]?\\d{4}[\\s-]?\\d{4}(?![\\s-]?\\d)",
    flags: "g",
  },
];

function replaceRule(text: string, rule: PatternRule): string {
  const regex = new RegExp(rule.source, rule.flags ?? "g");
  return text.replace(regex, (match) => {
    if (rule.validate && !rule.validate(match)) return match;
    return `[REDACTED:${rule.category.toUpperCase()}]`;
  });
}

function ruleMatches(text: string, rule: PatternRule): boolean {
  const regex = new RegExp(rule.source, rule.flags ?? "g");
  for (const match of text.matchAll(regex)) {
    if (!rule.validate || rule.validate(match[0])) return true;
  }
  return false;
}

export function inspectSensitiveData(text: unknown): SensitiveDataInspection {
  if (typeof text !== "string" || text.length === 0) {
    return { blocked: false, categories: [], redacted_text: "" };
  }

  const categories: SensitiveDataCategory[] = [];
  let redacted = text;
  for (const rule of RULES) {
    if (ruleMatches(redacted, rule)) {
      if (!categories.includes(rule.category)) categories.push(rule.category);
      redacted = replaceRule(redacted, rule);
    }
  }

  return {
    blocked: categories.length > 0,
    categories,
    redacted_text: redacted,
  };
}

export function containsSensitiveData(text: unknown): boolean {
  return inspectSensitiveData(text).blocked;
}

export function redactSensitiveData(text: string): string {
  return inspectSensitiveData(text).redacted_text;
}

/**
 * Emits sanitized text at line boundaries. Whitespace is not a safe boundary
 * because spaced identifiers (cards, Aadhaar) would be split before inspection;
 * the tail is held back so an identifier split across model tokens is caught.
 */
export class StreamingPrivacyFilter {
  private buffer = "";
  private emitted = 0;
  private readonly holdback: number;

  constructor(holdback = 256) {
    this.holdback = Math.max(64, Math.trunc(holdback));
  }

  push(token: string): string {
    if (typeof token !== "string" || token.length === 0) return "";
    this.buffer += token;
    if (this.buffer.length <= this.holdback) return "";

    const limit = this.buffer.length - this.holdback;
    const cut = Math.max(
      this.buffer.lastIndexOf("\n", limit),
      this.buffer.lastIndexOf("\r", limit),
    );
    if (cut <= this.emitted) return "";

    const chunk = this.buffer.slice(this.emitted, cut);
    this.emitted = cut;
    return redactSensitiveData(chunk);
  }

  flush(): string {
    if (this.emitted >= this.buffer.length) return "";
    const chunk = this.buffer.slice(this.emitted);
    this.emitted = this.buffer.length;
    return redactSensitiveData(chunk);
  }
}

export function sensitiveDataError(categories: SensitiveDataCategory[]): string {
  return (
    "This content contains private financial or personal data and was blocked. " +
    `Blocked categories: ${categories.join(", ")}. ` +
    "TEJAURA never accepts UPI IDs, bank account numbers, card numbers, government IDs, " +
    "credentials, or personal contact details. Remove the data and try again."
  );
}
