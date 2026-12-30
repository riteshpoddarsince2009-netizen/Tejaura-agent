import type { FileSection } from "../file-types.ts";
import { SafeZipArchive } from "../zip-reader.ts";
import {
  collectText,
  nodeChildren,
  nodeName,
  parseOrderedXml,
  type OrderedXmlNode,
} from "./xml-utils.ts";

export interface OoxmlExtraction {
  sections: FileSection[];
  metadata: Record<string, unknown>;
  warnings: string[];
}

const MAX_DOCX_PARAGRAPHS = 50_000;
const MAX_XLSX_ROWS = 5_000;
const MAX_XLSX_COLUMNS = 100;
const MAX_PPTX_SLIDES = 500;
const MAX_PPTX_TEXT_PER_SLIDE = 200_000;

function localName(name: string): string {
  return name.includes(":") ? name.slice(name.lastIndexOf(":") + 1) : name;
}

function findAll(
  nodes: OrderedXmlNode[],
  target: string,
  output: OrderedXmlNode[] = [],
): OrderedXmlNode[] {
  for (const node of nodes) {
    const name = nodeName(node);
    if (name) {
      if (localName(name) === target) output.push(node);
      findAll(nodeChildren(node[name]), target, output);
    }
  }
  return output;
}

function firstText(nodes: OrderedXmlNode[], target: string): string | null {
  const found = findAll(nodes, target)[0];
  if (!found) return null;
  const name = nodeName(found);
  if (!name) return null;
  const text = collectText(found[name]).trim();
  return text.length > 0 ? text : null;
}

function attributesOf(node: OrderedXmlNode): Record<string, string> {
  const raw = node[":@"];
  if (!raw || typeof raw !== "object") return {};
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" || typeof value === "number") {
      output[key.startsWith("@_") ? key.slice(2) : key] = String(value);
    }
  }
  return output;
}

function textContentOfFile(zip: SafeZipArchive, name: string): string | null {
  if (!zip.has(name)) return null;
  return zip.readText(name);
}

function parseXmlFile(zip: SafeZipArchive, name: string): OrderedXmlNode[] | null {
  const text = textContentOfFile(zip, name);
  if (text === null) return null;
  return parseOrderedXml(text);
}

function appendText(
  value: string,
  output: string[],
  state: { chars: number; maxChars: number },
): void {
  if (state.chars >= state.maxChars) return;
  const remaining = state.maxChars - state.chars;
  const sliced = value.length > remaining ? value.slice(0, remaining) : value;
  output.push(sliced);
  state.chars += sliced.length;
}

function walkWordNodes(
  nodes: OrderedXmlNode[],
  output: string[],
  state: { chars: number; maxChars: number; paragraphs: number },
): void {
  for (const node of nodes) {
    if (state.chars >= state.maxChars) return;
    const text = node["#text"];
    if (typeof text === "string" || typeof text === "number") {
      appendText(String(text), output, state);
      continue;
    }
    const name = nodeName(node);
    if (!name) continue;
    const local = localName(name);
    const children = nodeChildren(node[name]);
    if (local === "t") {
      appendText(collectText(node[name]), output, state);
      continue;
    }
    if (local === "tab") {
      appendText("\t", output, state);
      continue;
    }
    if (local === "br" || local === "cr") {
      appendText("\n", output, state);
      continue;
    }
    if (local === "p") {
      state.paragraphs += 1;
      if (state.paragraphs <= MAX_DOCX_PARAGRAPHS) {
        walkWordNodes(children, output, state);
        appendText("\n", output, state);
      }
      continue;
    }
    if (local === "tc") {
      walkWordNodes(children, output, state);
      appendText("\t", output, state);
      continue;
    }
    if (local === "tr") {
      walkWordNodes(children, output, state);
      appendText("\n", output, state);
      continue;
    }
    walkWordNodes(children, output, state);
  }
}

function officeMetadata(zip: SafeZipArchive): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  try {
    const core = parseXmlFile(zip, "docProps/core.xml");
    if (core) {
      const pairs: Array<[string, string]> = [
        ["title", "title"],
        ["creator", "creator"],
        ["subject", "subject"],
        ["description", "description"],
        ["lastModifiedBy", "last_modified_by"],
        ["created", "created"],
        ["modified", "modified"],
      ];
      for (const [tag, key] of pairs) {
        const value = firstText(core, tag);
        if (value) metadata[key] = value;
      }
    }
    const app = parseXmlFile(zip, "docProps/app.xml");
    if (app) {
      for (const [tag, key] of [
        ["Pages", "page_count"],
        ["Slides", "slide_count"],
        ["Company", "company"],
        ["Application", "application"],
      ] as Array<[string, string]>) {
        const value = firstText(app, tag);
        if (value) metadata[key] = value;
      }
    }
  } catch {
    // Metadata is optional; malformed optional metadata does not invalidate the document.
  }
  return metadata;
}

export function extractDocx(bytes: Buffer, maxChars: number): OoxmlExtraction {
  const zip = SafeZipArchive.open(bytes);
  if (!zip.has("[Content_Types].xml") || !zip.has("word/document.xml")) {
    throw new Error("DOCX_STRUCTURE_INVALID");
  }
  const document = parseXmlFile(zip, "word/document.xml");
  if (!document) throw new Error("DOCX_DOCUMENT_MISSING");
  const output: string[] = [];
  const state = { chars: 0, maxChars, paragraphs: 0 };
  walkWordNodes(document, output, state);
  const sections: FileSection[] = [{ label: "Document body", text: output.join("").trimEnd() }];
  for (const name of [
    "word/header1.xml",
    "word/footer1.xml",
    "word/footnotes.xml",
    "word/endnotes.xml",
  ]) {
    if (!zip.has(name)) continue;
    const parsed = parseXmlFile(zip, name);
    if (!parsed) continue;
    const part: string[] = [];
    walkWordNodes(parsed, part, state);
    if (part.join("").trim().length > 0) {
      sections.push({
        label: name.replace("word/", "").replace(".xml", ""),
        text: part.join("").trim(),
      });
    }
  }
  return {
    sections,
    metadata: {
      ...officeMetadata(zip),
      entry_count: zip.list().length,
      paragraph_count: state.paragraphs,
      truncated: state.chars >= maxChars || state.paragraphs > MAX_DOCX_PARAGRAPHS,
    },
    warnings:
      state.chars >= maxChars || state.paragraphs > MAX_DOCX_PARAGRAPHS
        ? ["Document extraction reached its bounded text or paragraph limit."]
        : [],
  };
}

function normalizeZipTarget(target: string): string | null {
  const normalized = target.replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized.includes("..")) return null;
  if (normalized.startsWith("xl/")) return normalized;
  return `xl/${normalized}`;
}

function columnIndex(reference: string): number {
  const letters = (reference.match(/^[A-Z]+/i)?.[0] ?? "").toUpperCase();
  if (letters.length === 0) return 0;
  let value = 0;
  for (const character of letters) value = value * 26 + (character.charCodeAt(0) - 64);
  return Math.max(0, value - 1);
}

export function extractXlsx(bytes: Buffer, maxChars: number): OoxmlExtraction {
  const zip = SafeZipArchive.open(bytes);
  if (!zip.has("[Content_Types].xml") || !zip.has("xl/workbook.xml")) {
    throw new Error("XLSX_STRUCTURE_INVALID");
  }
  const workbook = parseXmlFile(zip, "xl/workbook.xml");
  if (!workbook) throw new Error("XLSX_WORKBOOK_MISSING");

  const relationshipTargets = new Map<string, string>();
  const rels = parseXmlFile(zip, "xl/_rels/workbook.xml.rels");
  if (rels) {
    for (const relationship of findAll(rels, "Relationship")) {
      const attrs = attributesOf(relationship);
      const id = attrs.Id ?? attrs.id;
      const target = attrs.Target ?? attrs.target;
      if (id && target) {
        const normalized = normalizeZipTarget(target);
        if (normalized) relationshipTargets.set(id, normalized);
      }
    }
  }

  const sharedStrings: string[] = [];
  const shared = parseXmlFile(zip, "xl/sharedStrings.xml");
  if (shared) {
    for (const item of findAll(shared, "si")) {
      const name = nodeName(item);
      sharedStrings.push(name ? collectText(item[name]) : "");
      if (sharedStrings.length >= 200_000) break;
    }
  }

  const sheetNodes = findAll(workbook, "sheet");
  const sheets = sheetNodes.slice(0, 200).map((sheet, index) => {
    const attrs = attributesOf(sheet);
    const relationId = attrs["r:id"] ?? attrs.id ?? "";
    return {
      name: attrs.name ?? `Sheet${index + 1}`,
      target: relationshipTargets.get(relationId) ?? `xl/worksheets/sheet${index + 1}.xml`,
    };
  });

  const sections: FileSection[] = [];
  const sheetMetadata: Array<Record<string, unknown>> = [];
  const warnings: string[] = [];
  let chars = 0;
  for (const sheet of sheets) {
    if (chars >= maxChars) {
      warnings.push("Spreadsheet extraction reached its bounded text limit.");
      break;
    }
    if (!zip.has(sheet.target)) {
      warnings.push(`Worksheet ${sheet.name} is missing from the workbook archive.`);
      continue;
    }
    const worksheet = parseXmlFile(zip, sheet.target);
    if (!worksheet) {
      warnings.push(`Worksheet ${sheet.name} could not be parsed.`);
      continue;
    }
    const rows = findAll(worksheet, "row");
    const lines: string[] = [];
    let nonEmptyRows = 0;
    for (const row of rows.slice(0, MAX_XLSX_ROWS)) {
      if (chars >= maxChars) break;
      const rowName = nodeName(row);
      if (!rowName) continue;
      const cells = findAll(nodeChildren(row[rowName]), "c");
      const values: string[] = [];
      for (const cell of cells.slice(0, MAX_XLSX_COLUMNS)) {
        const attrs = attributesOf(cell);
        const cellName = nodeName(cell);
        if (!cellName) continue;
        const children = nodeChildren(cell[cellName]);
        const valueNode = children.find((child) => {
          const name = nodeName(child);
          return name ? localName(name) === "v" || localName(name) === "is" : false;
        });
        let value = "";
        if (valueNode) {
          const valueName = nodeName(valueNode);
          if (valueName) {
            const raw =
              localName(valueName) === "is"
                ? collectText(valueNode[valueName])
                : collectText(valueNode[valueName]);
            if (attrs.t === "s") {
              const index = Number.parseInt(raw, 10);
              value = Number.isFinite(index) ? (sharedStrings[index] ?? "") : "";
            } else if (attrs.t === "b") {
              value = raw === "1" ? "TRUE" : "FALSE";
            } else {
              value = raw;
            }
          }
        }
        const index = columnIndex(attrs.r ?? "");
        while (values.length < Math.min(index, MAX_XLSX_COLUMNS - 1)) values.push("");
        values[index] = value.replace(/\r?\n/g, " ");
      }
      if (values.some((value) => value.trim().length > 0)) {
        nonEmptyRows += 1;
        const line = values.join("\t").trimEnd();
        lines.push(line);
        chars += line.length + 1;
        if (chars >= maxChars) {
          warnings.push("Spreadsheet extraction reached its bounded text limit.");
          break;
        }
      }
    }
    const text = lines.join("\n");
    if (text.length > 0) sections.push({ label: `Sheet: ${sheet.name}`, text });
    sheetMetadata.push({
      name: sheet.name,
      non_empty_rows: nonEmptyRows,
      row_limit: MAX_XLSX_ROWS,
      column_limit: MAX_XLSX_COLUMNS,
      truncated: rows.length > MAX_XLSX_ROWS || chars >= maxChars,
    });
  }
  if (sections.length === 0) {
    throw new Error("XLSX_NO_READABLE_CELLS");
  }
  if (sheets.length === 0) warnings.push("Workbook contains no worksheets.");
  return {
    sections,
    metadata: {
      ...officeMetadata(zip),
      sheet_count: sheets.length,
      sheet_names: sheets.map((sheet) => sheet.name),
      sheets: sheetMetadata,
      row_limit: MAX_XLSX_ROWS,
      column_limit: MAX_XLSX_COLUMNS,
      truncated: chars >= maxChars,
    },
    warnings,
  };
}

function walkPresentationNodes(
  nodes: OrderedXmlNode[],
  output: string[],
  state: { chars: number; maxChars: number },
): void {
  for (const node of nodes) {
    if (state.chars >= state.maxChars) return;
    const text = node["#text"];
    if (typeof text === "string" || typeof text === "number") {
      appendText(String(text), output, state);
      continue;
    }
    const name = nodeName(node);
    if (!name) continue;
    const local = localName(name);
    const children = nodeChildren(node[name]);
    if (local === "t") {
      appendText(collectText(node[name]), output, state);
      continue;
    }
    if (local === "br") {
      appendText("\n", output, state);
      continue;
    }
    if (local === "tab") {
      appendText("\t", output, state);
      continue;
    }
    if (local === "p") {
      walkPresentationNodes(children, output, state);
      appendText("\n", output, state);
      continue;
    }
    walkPresentationNodes(children, output, state);
  }
}

export function extractPptx(bytes: Buffer, maxChars: number): OoxmlExtraction {
  const zip = SafeZipArchive.open(bytes);
  if (!zip.has("[Content_Types].xml") || !zip.has("ppt/presentation.xml")) {
    throw new Error("PPTX_STRUCTURE_INVALID");
  }
  const slides = zip
    .list()
    .map((entry) => entry.name)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((left, right) => {
      const leftNumber = Number(left.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      const rightNumber = Number(right.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      return leftNumber - rightNumber;
    })
    .slice(0, MAX_PPTX_SLIDES);
  const sections: FileSection[] = [];
  const state = { chars: 0, maxChars };
  for (const [index, name] of slides.entries()) {
    if (state.chars >= maxChars) break;
    const parsed = parseXmlFile(zip, name);
    if (!parsed) continue;
    const output: string[] = [];
    const slideState = {
      chars: 0,
      maxChars: Math.min(MAX_PPTX_TEXT_PER_SLIDE, maxChars - state.chars),
    };
    walkPresentationNodes(parsed, output, slideState);
    const text = output.join("").trim();
    state.chars += slideState.chars;
    if (text.length > 0) sections.push({ label: `Slide ${index + 1}`, text });
  }
  const notes = zip
    .list()
    .map((entry) => entry.name)
    .filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name))
    .sort();
  for (const name of notes.slice(0, MAX_PPTX_SLIDES)) {
    if (state.chars >= maxChars) break;
    const parsed = parseXmlFile(zip, name);
    if (!parsed) continue;
    const output: string[] = [];
    const noteState = { chars: 0, maxChars: maxChars - state.chars };
    walkPresentationNodes(parsed, output, noteState);
    const text = output.join("").trim();
    state.chars += noteState.chars;
    if (text.length > 0) sections.push({ label: `Notes: ${name.split("/").pop()}`, text });
  }
  if (sections.length === 0) throw new Error("PPTX_NO_READABLE_TEXT");
  return {
    sections,
    metadata: {
      ...officeMetadata(zip),
      slide_count: slides.length,
      notes_count: notes.length,
      truncated: state.chars >= maxChars || slides.length >= MAX_PPTX_SLIDES,
    },
    warnings:
      state.chars >= maxChars || slides.length >= MAX_PPTX_SLIDES
        ? ["Presentation extraction reached its bounded slide or text limit."]
        : [],
  };
}
