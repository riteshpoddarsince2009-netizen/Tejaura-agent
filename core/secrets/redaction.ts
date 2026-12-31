const REDACTED_MARKER = "[REDACTED]";

/**
 * Replaces exact occurrences of known secret values inside a string without
 * leaking lengths or prefixes.
 */
export function redactKnownSecrets(
  input: string,
  knownSecrets: readonly (string | null | undefined)[],
): string {
  if (typeof input !== "string" || input.length === 0) {
    return input;
  }

  const candidates = knownSecrets
    .filter((value): value is string => typeof value === "string" && value.length >= 4)
    .sort((a, b) => b.length - a.length);

  let output = input;
  for (const secret of candidates) {
    if (output.includes(secret)) {
      output = output.split(secret).join(REDACTED_MARKER);
    }
  }
  return output;
}
