import type { FileFormatDefinition, FileKind } from "./file-types.ts";
import {
  declaredMimeCompatible,
  detectSignature,
  formatByExtension,
  looksLikeUtf8Text,
  normalizeMime,
} from "./file-formats.ts";
import { sanitizeFilename, type SafeFilename } from "./file-storage.ts";
import { SafeZipArchive, ZipLimitError } from "./zip-reader.ts";

export interface ValidatedUpload {
  filename: SafeFilename;
  definition: FileFormatDefinition;
  detected_mime: string;
  kind: FileKind;
  format: string;
  zip_entry_count: number | null;
}

export class FileValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new FileValidationError(code, message);
}

const OOXML_PARTS: Record<string, string> = {
  DOCX: "word/document.xml",
  XLSX: "xl/workbook.xml",
  PPTX: "ppt/presentation.xml",
};

export function validateUpload(input: {
  filename: string;
  declared_mime: string | null;
  bytes: Buffer;
  maxBytes: number;
}): ValidatedUpload {
  if (!Buffer.isBuffer(input.bytes)) fail("FILE_BODY_REQUIRED", "File body is required.");
  if (input.bytes.length === 0) fail("FILE_EMPTY", "Empty files are not accepted.");
  if (input.bytes.length > input.maxBytes) {
    fail("FILE_TOO_LARGE", `File exceeds the ${input.maxBytes}-byte upload limit.`);
  }
  let filename: SafeFilename;
  try {
    filename = sanitizeFilename(input.filename);
  } catch (error) {
    const code = error instanceof Error ? error.message : "FILENAME_INVALID";
    fail(code, "Filename is missing, unsafe, reserved, or too long.");
  }
  const definition = formatByExtension(filename.extension);
  if (!definition) fail("FORMAT_UNSUPPORTED", "This file extension is not supported.");
  const declared = normalizeMime(input.declared_mime);
  if (!declaredMimeCompatible(declared, definition)) {
    fail("MIME_TYPE_MISMATCH", "Declared MIME type is not compatible with the file extension.");
  }

  const signature = detectSignature(input.bytes);
  let detectedMime = definition.mime_types[0]!;
  let zipEntryCount: number | null = null;

  if (definition.format === "PDF") {
    if (signature.family !== "pdf")
      fail("FILE_SIGNATURE_MISMATCH", "File does not contain a valid PDF signature.");
  } else if (
    definition.format === "DOCX" ||
    definition.format === "XLSX" ||
    definition.format === "PPTX"
  ) {
    if (signature.family !== "zip")
      fail("FILE_SIGNATURE_MISMATCH", "Office document is not a valid ZIP container.");
    let zip: SafeZipArchive;
    try {
      zip = SafeZipArchive.open(input.bytes);
    } catch (error) {
      if (error instanceof ZipLimitError) fail(error.code, error.message);
      fail(
        "FILE_SIGNATURE_MISMATCH",
        "Office document ZIP container could not be inspected safely.",
      );
    }
    zipEntryCount = zip.list().length;
    if (!zip.has("[Content_Types].xml")) {
      fail("FILE_SIGNATURE_MISMATCH", "Office document is missing [Content_Types].xml.");
    }
    const required = OOXML_PARTS[definition.format]!;
    if (!zip.has(required)) {
      fail("FILE_SIGNATURE_MISMATCH", `Office document is missing ${required}.`);
    }
  } else if (definition.kind === "document") {
    if (signature.family !== "text" || !looksLikeUtf8Text(input.bytes)) {
      fail("FILE_SIGNATURE_MISMATCH", "Text document is not valid UTF-8 text.");
    }
    detectedMime = definition.mime_types[0]!;
  } else if (definition.format === "PNG") {
    if (signature.family !== "png")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid PNG image.");
  } else if (definition.format === "JPEG") {
    if (signature.family !== "jpeg")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid JPEG image.");
  } else if (definition.format === "GIF") {
    if (signature.family !== "gif")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid GIF image.");
  } else if (definition.format === "WEBP") {
    if (signature.family !== "webp")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid WEBP image.");
  } else if (definition.format === "MP3") {
    if (signature.family !== "mp3")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid MP3 audio file.");
  } else if (definition.format === "WAV") {
    if (signature.family !== "wav")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid WAV audio file.");
  } else if (definition.format === "M4A") {
    if (signature.family !== "m4a" && signature.family !== "mp4") {
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid M4A audio container.");
    }
  } else if (definition.format === "AAC") {
    if (signature.family !== "aac")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid AAC audio file.");
  } else if (definition.format === "OGG") {
    if (signature.family !== "ogg")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid OGG audio file.");
  } else if (definition.format === "FLAC") {
    if (signature.family !== "flac")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid FLAC audio file.");
  } else if (definition.format === "MP4") {
    if (signature.family !== "mp4")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid MP4 video container.");
  } else if (definition.format === "MOV") {
    if (signature.family !== "mov")
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid MOV video container.");
  } else if (definition.format === "WEBM" || definition.format === "MKV") {
    if (signature.family !== "webm") {
      fail("FILE_SIGNATURE_MISMATCH", "File is not a valid WebM/Matroska container.");
    }
    detectedMime = definition.mime_types[0]!;
  } else {
    fail("FORMAT_UNSUPPORTED", "This file format is not supported.");
  }

  return {
    filename,
    definition,
    detected_mime: detectedMime,
    kind: definition.kind,
    format: definition.format,
    zip_entry_count: zipEntryCount,
  };
}
