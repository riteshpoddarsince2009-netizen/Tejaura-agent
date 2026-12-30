export function extractJsonObject(text: string): string | null {
  const withoutFence = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const firstBrace = withoutFence.indexOf("{");
  const lastBrace = withoutFence.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  return withoutFence.slice(firstBrace, lastBrace + 1);
}

function escapeControlCharsInStrings(candidate: string): string {
  let output = "";
  let inString = false;
  let escaped = false;
  for (const char of candidate) {
    if (!inString) {
      output += char;
      if (char === '"') inString = true;
      continue;
    }
    if (escaped) {
      output += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      output += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      output += char;
      inString = false;
      continue;
    }
    if (char === "\n") output += "\\n";
    else if (char === "\r") output += "\\r";
    else if (char === "\t") output += "\\t";
    else if (char < " ") output += `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    else output += char;
  }
  return output;
}

function removeTrailingCommas(candidate: string): string {
  let output = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < candidate.length; index += 1) {
    const char = candidate[index]!;
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === ",") {
      let next = index + 1;
      while (next < candidate.length && /\s/.test(candidate[next]!)) next += 1;
      if (candidate[next] === "}" || candidate[next] === "]") continue;
    }
    output += char;
  }
  return output;
}

export function parseRecoveredJsonObject(text: string): Record<string, unknown> | null {
  const candidate = extractJsonObject(text);
  if (!candidate) return null;
  const attempts = [
    candidate,
    escapeControlCharsInStrings(candidate),
    removeTrailingCommas(escapeControlCharsInStrings(candidate)),
  ];
  for (const attempt of attempts) {
    try {
      const parsed: unknown = JSON.parse(attempt);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try the next repair pass
    }
  }
  return null;
}
