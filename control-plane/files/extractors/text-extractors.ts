import { XMLValidator } from "fast-xml-parser";

import type { FileSection } from "../file-types.ts";
import { flattenXmlText, parseOrderedXml } from "./xml-utils.ts";

const MAX_ROWS = 10_000;
const MAX_COLUMNS = 512;

export interface TextExtraction {
  sections: FileSection[];
  metadata: Record<string, unknown>;
  warnings: string[];
}

export function decodeUtf8(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    throw new Error("TEXT_ENCODING_UNSUPPORTED");
  }
}

export function extractPlainText(bytes: Buffer, format: "TXT" | "MD"): TextExtraction {
  const text = decodeUtf8(bytes);
  const metadata: Record<string, unknown> = { line_count: text.split(/\r?\n/).length };
  if (format === "MD") {
    const headings = [...text.matchAll(/^(#{1,6})\s+(.+)$/gm)].map((match) => ({
      level: match[1]!.length,
      title: match[2]!.trim(),
    }));
    metadata.headings = headings.slice(0, 100);
    metadata.heading_count = headings.length;
  }
  return { sections: [{ label: "Document", text }], metadata, warnings: [] };
}

export function parseCsv(text: string): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let truncated = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (character === '"') {
      inQuotes = true;
      continue;
    }
    if (character === ",") {
      if (row.length < MAX_COLUMNS) row.push(cell);
      cell = "";
      continue;
    }
    if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      if (row.length < MAX_COLUMNS) row.push(cell.replace(/\r$/, ""));
      if (rows.length < MAX_ROWS) rows.push(row);
      else truncated = true;
      row = [];
      cell = "";
      continue;
    }
    cell += character;
  }
  if (cell.length > 0 || row.length > 0) {
    if (row.length < MAX_COLUMNS) row.push(cell);
    if (rows.length < MAX_ROWS) rows.push(row);
    else truncated = true;
  }
  return { rows, truncated: truncated || inQuotes };
}

export function extractCsv(bytes: Buffer): TextExtraction {
  const text = decodeUtf8(bytes);
  const parsed = parseCsv(text);
  const columnCount = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const warnings: string[] = [];
  if (parsed.truncated) warnings.push("CSV parsing stopped at the bounded row or column limit.");
  return {
    sections: [{ label: "CSV rows", text: text.trimEnd() }],
    metadata: {
      row_count: parsed.rows.length,
      column_count: columnCount,
      header: parsed.rows[0]?.slice(0, MAX_COLUMNS) ?? [],
      row_limit: MAX_ROWS,
      column_limit: MAX_COLUMNS,
      truncated: parsed.truncated,
    },
    warnings,
  };
}

export function extractJson(bytes: Buffer): TextExtraction {
  const text = decodeUtf8(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("JSON_INVALID");
  }
  const metadata: Record<string, unknown> = {
    json_type: Array.isArray(parsed) ? "array" : parsed === null ? "null" : typeof parsed,
  };
  if (Array.isArray(parsed)) metadata.array_length = parsed.length;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    metadata.top_level_keys = Object.keys(parsed as Record<string, unknown>).slice(0, 100);
  }
  return {
    sections: [{ label: "JSON document", text: JSON.stringify(parsed, null, 2) }],
    metadata,
    warnings: [],
  };
}

export function extractXml(bytes: Buffer, maxChars: number): TextExtraction {
  const text = decodeUtf8(bytes);
  if (XMLValidator.validate(text, { allowBooleanAttributes: true }) !== true) {
    throw new Error("XML_INVALID");
  }
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) {
    throw new Error("XML_DTD_REJECTED");
  }
  const parsed = parseOrderedXml(text);
  const first = parsed.find((entry) => !entry["#text"] && !entry[":@"]);
  const root = first ? (Object.keys(first).find((key) => key !== ":@") ?? null) : null;
  const flattened = flattenXmlText(parsed, maxChars);
  return {
    sections: [{ label: "XML content", text: flattened || text }],
    metadata: {
      root_element: root,
      flattened: flattened !== text,
    },
    warnings: [],
  };
}
