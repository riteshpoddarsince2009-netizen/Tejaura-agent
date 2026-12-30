import { formatByExtension } from "./file-formats.ts";
import type { FileExtraction, FileSection } from "./file-types.ts";
import { extractPdf } from "./extractors/pdf-extractor.ts";
import { extractDocx, extractPptx, extractXlsx } from "./extractors/ooxml-extractor.ts";
import {
  extractCsv,
  extractJson,
  extractPlainText,
  extractXml,
} from "./extractors/text-extractors.ts";
import {
  extractAacMetadata,
  extractFlacMetadata,
  extractGifMetadata,
  extractJpegMetadata,
  extractMp3Metadata,
  extractMp4Metadata,
  extractOggMetadata,
  extractPngMetadata,
  extractWavMetadata,
  extractWebmMetadata,
  extractWebpMetadata,
} from "./media-metadata.ts";

function joinSections(
  sections: FileSection[],
  maxChars: number,
): { text: string; truncated: boolean } {
  const parts: string[] = [];
  let chars = 0;
  for (const section of sections) {
    if (chars >= maxChars) break;
    const header = `[${section.label}]\n`;
    const remaining = maxChars - chars - header.length;
    if (remaining <= 0) break;
    const body = section.text.length > remaining ? section.text.slice(0, remaining) : section.text;
    parts.push(`${header}${body}`);
    chars += header.length + body.length;
  }
  return { text: parts.join("\n\n"), truncated: chars >= maxChars };
}

function result(
  mime: string,
  kind: FileExtraction["kind"],
  metadata: Record<string, unknown>,
  sections: FileSection[],
  warnings: string[],
  maxChars: number,
): FileExtraction {
  const joined = joinSections(sections, maxChars);
  return {
    detected_mime: mime,
    kind,
    metadata,
    sections,
    text: joined.text,
    text_truncated: joined.truncated,
    warnings,
  };
}

export async function extractFile(input: {
  format: string;
  extension: string;
  bytes: Buffer;
  maxChars: number;
}): Promise<FileExtraction> {
  const definition = formatByExtension(input.extension);
  if (!definition) throw new Error("FORMAT_UNSUPPORTED");
  const format = input.format;
  if (format === "TXT" || format === "MD") {
    const extracted = extractPlainText(input.bytes, format);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "CSV") {
    const extracted = extractCsv(input.bytes);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "JSON") {
    const extracted = extractJson(input.bytes);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "XML") {
    const extracted = extractXml(input.bytes, input.maxChars);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "PDF") {
    const extracted = await extractPdf(input.bytes, input.maxChars);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "DOCX") {
    const extracted = extractDocx(input.bytes, input.maxChars);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "XLSX") {
    const extracted = extractXlsx(input.bytes, input.maxChars);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "PPTX") {
    const extracted = extractPptx(input.bytes, input.maxChars);
    return result(
      definition.mime_types[0]!,
      definition.kind,
      extracted.metadata,
      extracted.sections,
      extracted.warnings,
      input.maxChars,
    );
  }
  if (format === "PNG" || format === "JPEG" || format === "GIF" || format === "WEBP") {
    const metadata =
      format === "PNG"
        ? extractPngMetadata(input.bytes)
        : format === "JPEG"
          ? extractJpegMetadata(input.bytes)
          : format === "GIF"
            ? extractGifMetadata(input.bytes)
            : extractWebpMetadata(input.bytes);
    return result(
      definition.mime_types[0]!,
      "image",
      metadata.metadata,
      [],
      [
        ...metadata.warnings,
        "OCR and image understanding are unavailable unless a local OCR engine is configured.",
      ],
      input.maxChars,
    );
  }
  if (
    format === "MP3" ||
    format === "WAV" ||
    format === "M4A" ||
    format === "AAC" ||
    format === "OGG" ||
    format === "FLAC"
  ) {
    const metadata =
      format === "MP3"
        ? extractMp3Metadata(input.bytes)
        : format === "WAV"
          ? extractWavMetadata(input.bytes)
          : format === "M4A"
            ? extractMp4Metadata(input.bytes)
            : format === "AAC"
              ? extractAacMetadata(input.bytes)
              : format === "OGG"
                ? extractOggMetadata(input.bytes)
                : extractFlacMetadata(input.bytes);
    return result(
      definition.mime_types[0]!,
      "audio",
      metadata.metadata,
      [],
      [
        ...metadata.warnings,
        "Audio transcription requires a verified local STT worker and is not automatic.",
      ],
      input.maxChars,
    );
  }
  if (format === "MP4" || format === "MOV" || format === "WEBM" || format === "MKV") {
    const metadata =
      format === "MP4" || format === "MOV"
        ? extractMp4Metadata(input.bytes)
        : extractWebmMetadata(input.bytes, format);
    return result(
      definition.mime_types[0]!,
      "video",
      metadata.metadata,
      [],
      [...metadata.warnings, "Video ingestion is metadata-only in this build."],
      input.maxChars,
    );
  }
  throw new Error("FORMAT_UNSUPPORTED");
}
