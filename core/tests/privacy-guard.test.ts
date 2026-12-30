import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  StreamingPrivacyFilter,
  containsSensitiveData,
  inspectSensitiveData,
  redactSensitiveData,
  type SensitiveDataCategory,
} from "../privacy/index.ts";

describe("Privacy — sensitive financial and personal data guard", () => {
  const blockedSamples: Array<[string, string]> = [
    ["upi_id", "Pay me at ritesh@okaxis"],
    ["email", "Send the invoice to ritesh.poddar@example.com"],
    ["phone", "Call me on +91 9876543210"],
    ["bank_account", "Bank account no: 123456789012"],
    ["ifsc", "IFSC HDFC0001234"],
    ["card_number", "Card 4111 1111 1111 1111"],
    ["cvv", "CVV: 737"],
    ["upi_pin", "UPI PIN 4321"],
    ["aadhaar", "Aadhaar 2345 6789 0123"],
    ["pan", "PAN ABCDE1234F"],
    ["credential", "password: hunter2"],
    ["address", "Address: 12 MG Road, Bengaluru 560001"],
    ["date_of_birth", "DOB: 01/01/1990"],
  ];

  for (const [category, sample] of blockedSamples) {
    it(`blocks ${category}`, () => {
      const result = inspectSensitiveData(sample);
      assert.equal(result.blocked, true);
      assert.ok(
        result.categories.includes(category as SensitiveDataCategory),
        `expected ${category}`,
      );
      assert.equal(result.redacted_text.includes(sample), false);
    });
  }

  it("does not block ordinary business text", () => {
    const text =
      "Positioning: parent operating layer for the digital industry. " +
      "Channels: X, YouTube, Instagram. Revenue target 50000 in 2026. " +
      "Publish 5 posts per week after owner approval.";
    assert.equal(containsSensitiveData(text), false);
    assert.equal(redactSensitiveData(text), text);
  });

  it("redacts without returning the original value", () => {
    const redacted = redactSensitiveData("UPI: ritesh@okaxis and email a@b.com");
    assert.match(redacted, /\[REDACTED:UPI_ID\]/);
    assert.match(redacted, /\[REDACTED:EMAIL\]/);
    assert.equal(redacted.includes("ritesh@okaxis"), false);
    assert.equal(redacted.includes("a@b.com"), false);
  });

  it("holds back split identifiers while streaming and flushes sanitized text", () => {
    const filter = new StreamingPrivacyFilter(64);
    const chunks = ["Contact ", "me at ", "ritesh.poddar@", "example.com", " today."];
    let emitted = "";
    for (const chunk of chunks) emitted += filter.push(chunk);
    emitted += filter.flush();

    assert.equal(emitted.includes("ritesh.poddar@example.com"), false);
    assert.match(emitted, /\[REDACTED:EMAIL\]/);
  });

  it("does not leak a spaced card number across streaming chunks", () => {
    const filter = new StreamingPrivacyFilter(64);
    let emitted = "";
    emitted += filter.push(`${"a".repeat(120)} card 4111 1111`);
    emitted += filter.push(" 1111 1111");
    emitted += filter.push("\nDone");
    emitted += filter.flush();

    assert.equal(emitted.includes("4111"), false);
    assert.match(emitted, /\[REDACTED:CARD_NUMBER\]/);
  });
});
