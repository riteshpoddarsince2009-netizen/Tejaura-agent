import type { FileFormatDefinition, FileKind } from "./file-types.ts";

export const FILE_FORMATS: Readonly<Record<string, FileFormatDefinition>> = {
  txt: {
    format: "TXT",
    extensions: ["txt"],
    mime_types: ["text/plain"],
    kind: "document",
    accepts_generic_mime: true,
  },
  md: {
    format: "MD",
    extensions: ["md", "markdown"],
    mime_types: ["text/markdown", "text/plain"],
    kind: "document",
    accepts_generic_mime: true,
  },
  csv: {
    format: "CSV",
    extensions: ["csv"],
    mime_types: ["text/csv", "text/plain", "application/csv"],
    kind: "document",
    accepts_generic_mime: true,
  },
  json: {
    format: "JSON",
    extensions: ["json"],
    mime_types: ["application/json", "text/json", "text/plain"],
    kind: "document",
    accepts_generic_mime: true,
  },
  xml: {
    format: "XML",
    extensions: ["xml"],
    mime_types: ["application/xml", "text/xml"],
    kind: "document",
    accepts_generic_mime: true,
  },
  pdf: {
    format: "PDF",
    extensions: ["pdf"],
    mime_types: ["application/pdf"],
    kind: "document",
    accepts_generic_mime: false,
  },
  docx: {
    format: "DOCX",
    extensions: ["docx"],
    mime_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    kind: "document",
    accepts_generic_mime: true,
  },
  xlsx: {
    format: "XLSX",
    extensions: ["xlsx"],
    mime_types: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    kind: "document",
    accepts_generic_mime: true,
  },
  pptx: {
    format: "PPTX",
    extensions: ["pptx"],
    mime_types: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    kind: "document",
    accepts_generic_mime: true,
  },
  png: {
    format: "PNG",
    extensions: ["png"],
    mime_types: ["image/png"],
    kind: "image",
    accepts_generic_mime: false,
  },
  jpeg: {
    format: "JPEG",
    extensions: ["jpg", "jpeg"],
    mime_types: ["image/jpeg", "image/jpg"],
    kind: "image",
    accepts_generic_mime: false,
  },
  webp: {
    format: "WEBP",
    extensions: ["webp"],
    mime_types: ["image/webp"],
    kind: "image",
    accepts_generic_mime: false,
  },
  gif: {
    format: "GIF",
    extensions: ["gif"],
    mime_types: ["image/gif"],
    kind: "image",
    accepts_generic_mime: false,
  },
  mp3: {
    format: "MP3",
    extensions: ["mp3"],
    mime_types: ["audio/mpeg", "audio/mp3"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  wav: {
    format: "WAV",
    extensions: ["wav"],
    mime_types: ["audio/wav", "audio/x-wav", "audio/wave"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  m4a: {
    format: "M4A",
    extensions: ["m4a"],
    mime_types: ["audio/mp4", "audio/x-m4a"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  aac: {
    format: "AAC",
    extensions: ["aac"],
    mime_types: ["audio/aac", "audio/aacp"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  ogg: {
    format: "OGG",
    extensions: ["ogg", "oga"],
    mime_types: ["audio/ogg", "application/ogg"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  flac: {
    format: "FLAC",
    extensions: ["flac"],
    mime_types: ["audio/flac", "audio/x-flac"],
    kind: "audio",
    accepts_generic_mime: false,
  },
  mp4: {
    format: "MP4",
    extensions: ["mp4", "m4v"],
    mime_types: ["video/mp4"],
    kind: "video",
    accepts_generic_mime: false,
  },
  mov: {
    format: "MOV",
    extensions: ["mov"],
    mime_types: ["video/quicktime"],
    kind: "video",
    accepts_generic_mime: false,
  },
  webm: {
    format: "WEBM",
    extensions: ["webm"],
    mime_types: ["video/webm", "audio/webm"],
    kind: "video",
    accepts_generic_mime: false,
  },
  mkv: {
    format: "MKV",
    extensions: ["mkv"],
    mime_types: ["video/x-matroska", "audio/x-matroska"],
    kind: "video",
    accepts_generic_mime: false,
  },
};

const BY_EXTENSION = new Map<string, FileFormatDefinition>();
for (const definition of Object.values(FILE_FORMATS)) {
  for (const extension of definition.extensions) BY_EXTENSION.set(extension, definition);
}

export function formatByExtension(extension: string): FileFormatDefinition | null {
  return BY_EXTENSION.get(extension.toLowerCase()) ?? null;
}

export function isSupportedExtension(extension: string): boolean {
  return BY_EXTENSION.has(extension.toLowerCase());
}

export function extensionOf(filename: string): string {
  const index = filename.lastIndexOf(".");
  if (index <= 0 || index === filename.length - 1) return "";
  return filename.slice(index + 1).toLowerCase();
}

export function normalizeMime(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const mime = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return mime.length > 0 ? mime : null;
}

export function declaredMimeCompatible(
  declared: string | null,
  definition: FileFormatDefinition,
): boolean {
  if (!declared) return true;
  if (declared === "application/octet-stream" || declared === "binary/octet-stream") return true;
  if (definition.mime_types.includes(declared)) return true;
  if (
    definition.accepts_generic_mime &&
    (declared === "text/plain" || declared === "application/zip")
  ) {
    return true;
  }
  return false;
}

export interface DetectedSignature {
  format: string | null;
  mime: string;
  kind: FileKind | "archive" | "unknown";
  family:
    | "text"
    | "pdf"
    | "zip"
    | "png"
    | "jpeg"
    | "gif"
    | "webp"
    | "mp3"
    | "wav"
    | "m4a"
    | "aac"
    | "ogg"
    | "flac"
    | "mp4"
    | "mov"
    | "webm"
    | "unknown";
}

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function ascii(buffer: Buffer, start: number, end: number): string {
  return buffer.subarray(start, end).toString("ascii");
}

function mp4Brand(buffer: Buffer): string {
  return ascii(buffer, 8, 12).trim().toLowerCase();
}

export function detectSignature(buffer: Buffer): DetectedSignature {
  if (startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { format: "PDF", mime: "application/pdf", kind: "document", family: "pdf" };
  }
  if (
    startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(buffer, [0x50, 0x4b, 0x05, 0x06])
  ) {
    return { format: null, mime: "application/zip", kind: "archive", family: "zip" };
  }
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { format: "PNG", mime: "image/png", kind: "image", family: "png" };
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return { format: "JPEG", mime: "image/jpeg", kind: "image", family: "jpeg" };
  }
  if (ascii(buffer, 0, 6) === "GIF87a" || ascii(buffer, 0, 6) === "GIF89a") {
    return { format: "GIF", mime: "image/gif", kind: "image", family: "gif" };
  }
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP") {
    return { format: "WEBP", mime: "image/webp", kind: "image", family: "webp" };
  }
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WAVE") {
    return { format: "WAV", mime: "audio/wav", kind: "audio", family: "wav" };
  }
  if (ascii(buffer, 0, 4) === "fLaC") {
    return { format: "FLAC", mime: "audio/flac", kind: "audio", family: "flac" };
  }
  if (ascii(buffer, 0, 4) === "OggS") {
    return { format: "OGG", mime: "audio/ogg", kind: "audio", family: "ogg" };
  }
  if (
    ascii(buffer, 0, 3) === "ID3" ||
    (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0)
  ) {
    if (buffer[0] === 0xff && (buffer[1]! & 0xf6) === 0xf0) {
      return { format: "AAC", mime: "audio/aac", kind: "audio", family: "aac" };
    }
    return { format: "MP3", mime: "audio/mpeg", kind: "audio", family: "mp3" };
  }
  if (ascii(buffer, 4, 8) === "ftyp") {
    const brand = mp4Brand(buffer);
    if (brand === "qt") {
      return { format: "MOV", mime: "video/quicktime", kind: "video", family: "mov" };
    }
    if (brand === "m4a" || brand === "m4b" || brand === "m4p") {
      return { format: "M4A", mime: "audio/mp4", kind: "audio", family: "m4a" };
    }
    return { format: "MP4", mime: "video/mp4", kind: "video", family: "mp4" };
  }
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
    const head = ascii(buffer, 0, Math.min(buffer.length, 256)).toLowerCase();
    if (head.includes("webm")) {
      return { format: "WEBM", mime: "video/webm", kind: "video", family: "webm" };
    }
    return { format: "MKV", mime: "video/x-matroska", kind: "video", family: "webm" };
  }
  const sample = buffer.subarray(0, Math.min(buffer.length, 8_192));
  if (!sample.includes(0) && looksLikeUtf8Text(sample)) {
    return { format: null, mime: "text/plain", kind: "document", family: "text" };
  }
  return { format: null, mime: "application/octet-stream", kind: "unknown", family: "unknown" };
}

export function looksLikeUtf8Text(buffer: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return false;
  }
  let control = 0;
  for (const byte of buffer) {
    if (byte === 9 || byte === 10 || byte === 13) continue;
    if (byte < 32) control += 1;
  }
  return control / Math.max(buffer.length, 1) < 0.01;
}

export function safeMimeForExtension(extension: string): string {
  return formatByExtension(extension)?.mime_types[0] ?? "application/octet-stream";
}
