import zlib from "node:zlib";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const MAX_CENTRAL_DIRECTORY_BYTES = 8 * 1024 * 1024;
const MAX_NAME_BYTES = 512;
const MAX_ENTRY_COUNT = 2_000;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 150;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export interface ZipEntry {
  name: string;
  compression: 0 | 8;
  compressed_size: number;
  uncompressed_size: number;
  local_header_offset: number;
}

export class ZipLimitError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isUnsafeName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_NAME_BYTES) return true;
  if (name.startsWith("/") || name.startsWith("\\")) return true;
  if (/^[a-zA-Z]:/.test(name)) return true;
  const normalized = name.replace(/\\/g, "/");
  return normalized
    .split("/")
    .some((segment) => segment === ".." || segment === "" || segment.includes("\u0000"));
}

export class SafeZipArchive {
  private readonly buffer: Buffer;
  private readonly entries: Map<string, ZipEntry>;

  private constructor(buffer: Buffer, entries: Map<string, ZipEntry>) {
    this.buffer = buffer;
    this.entries = entries;
  }

  static open(buffer: Buffer): SafeZipArchive {
    if (buffer.length < 22) throw new ZipLimitError("ZIP_TOO_SMALL", "ZIP archive is too small.");
    const searchStart = Math.max(0, buffer.length - 65_557);
    let eocd = -1;
    for (let offset = buffer.length - 22; offset >= searchStart; offset -= 1) {
      if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
        eocd = offset;
        break;
      }
    }
    if (eocd < 0)
      throw new ZipLimitError("ZIP_INVALID", "ZIP end-of-central-directory record was not found.");

    const diskNumber = buffer.readUInt16LE(eocd + 4);
    const centralDisk = buffer.readUInt16LE(eocd + 6);
    const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
    const entryCount = buffer.readUInt16LE(eocd + 10);
    const centralSize = buffer.readUInt32LE(eocd + 12);
    const centralOffset = buffer.readUInt32LE(eocd + 16);
    if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) {
      throw new ZipLimitError("ZIP_MULTIDISK", "Multi-disk ZIP archives are not supported.");
    }
    if (entryCount > MAX_ENTRY_COUNT) {
      throw new ZipLimitError("ZIP_ENTRY_LIMIT", "ZIP archive contains too many entries.");
    }
    if (entryCount === 0) throw new ZipLimitError("ZIP_EMPTY", "ZIP archive contains no files.");
    if (centralSize > MAX_CENTRAL_DIRECTORY_BYTES) {
      throw new ZipLimitError("ZIP_CENTRAL_LIMIT", "ZIP central directory is too large.");
    }
    if (centralOffset + centralSize > buffer.length || centralOffset < 0) {
      throw new ZipLimitError("ZIP_INVALID", "ZIP central directory is outside the file.");
    }
    if (buffer.length >= 20 && buffer.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIGNATURE) {
      throw new ZipLimitError("ZIP64_UNSUPPORTED", "ZIP64 archives are not supported.");
    }

    const entries = new Map<string, ZipEntry>();
    let cursor = centralOffset;
    let totalUncompressed = 0;
    for (let index = 0; index < entryCount; index += 1) {
      if (
        cursor + 46 > centralOffset + centralSize ||
        buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE
      ) {
        throw new ZipLimitError("ZIP_INVALID", "ZIP central directory entry is malformed.");
      }
      const flags = buffer.readUInt16LE(cursor + 8);
      const compression = buffer.readUInt16LE(cursor + 10);
      const compressedSize = buffer.readUInt32LE(cursor + 20);
      const uncompressedSize = buffer.readUInt32LE(cursor + 24);
      const nameLength = buffer.readUInt16LE(cursor + 28);
      const extraLength = buffer.readUInt16LE(cursor + 30);
      const commentLength = buffer.readUInt16LE(cursor + 32);
      const localOffset = buffer.readUInt32LE(cursor + 42);
      if (
        nameLength === 0 ||
        nameLength > MAX_NAME_BYTES ||
        cursor + 46 + nameLength > buffer.length
      ) {
        throw new ZipLimitError("ZIP_INVALID", "ZIP entry name is malformed.");
      }
      const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
      if (isUnsafeName(name)) {
        throw new ZipLimitError("ZIP_PATH_TRAVERSAL", "ZIP entry uses an unsafe path.");
      }
      if ((flags & 0x0001) !== 0) {
        throw new ZipLimitError("ZIP_ENCRYPTED", "Encrypted ZIP entries are not supported.");
      }
      if (compression !== 0 && compression !== 8) {
        throw new ZipLimitError(
          "ZIP_COMPRESSION_UNSUPPORTED",
          "ZIP entry uses an unsupported compression method.",
        );
      }
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localOffset === 0xffffffff
      ) {
        throw new ZipLimitError("ZIP64_UNSUPPORTED", "ZIP64 entries are not supported.");
      }
      if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        throw new ZipLimitError(
          "ZIP_ENTRY_TOO_LARGE",
          "ZIP entry exceeds the uncompressed size limit.",
        );
      }
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new ZipLimitError(
          "ZIP_BOMB_SUSPECTED",
          "ZIP archive exceeds the total uncompressed size limit.",
        );
      }
      if (
        compression === 8 &&
        compressedSize > 0 &&
        uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO
      ) {
        throw new ZipLimitError("ZIP_BOMB_SUSPECTED", "ZIP entry compression ratio is suspicious.");
      }
      if (
        localOffset + 30 > buffer.length ||
        buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE
      ) {
        throw new ZipLimitError("ZIP_INVALID", "ZIP local header is malformed.");
      }
      if (entries.has(name)) {
        throw new ZipLimitError(
          "ZIP_DUPLICATE_ENTRY",
          "ZIP archive contains duplicate entry names.",
        );
      }
      entries.set(name, {
        name,
        compression,
        compressed_size: compressedSize,
        uncompressed_size: uncompressedSize,
        local_header_offset: localOffset,
      });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    if (cursor > centralOffset + centralSize) {
      throw new ZipLimitError("ZIP_INVALID", "ZIP central directory size is inconsistent.");
    }
    return new SafeZipArchive(buffer, entries);
  }

  list(): ZipEntry[] {
    return [...this.entries.values()];
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  readText(name: string, maxBytes = MAX_ENTRY_UNCOMPRESSED_BYTES): string {
    return this.read(name, maxBytes).toString("utf8");
  }

  read(name: string, maxBytes = MAX_ENTRY_UNCOMPRESSED_BYTES): Buffer {
    const entry = this.entries.get(name);
    if (!entry) throw new ZipLimitError("ZIP_ENTRY_MISSING", `ZIP entry ${name} was not found.`);
    if (entry.uncompressed_size > maxBytes) {
      throw new ZipLimitError("ZIP_ENTRY_TOO_LARGE", `ZIP entry ${name} exceeds the read limit.`);
    }
    const local = entry.local_header_offset;
    const nameLength = this.buffer.readUInt16LE(local + 26);
    const extraLength = this.buffer.readUInt16LE(local + 28);
    const dataStart = local + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressed_size;
    if (dataEnd > this.buffer.length) {
      throw new ZipLimitError("ZIP_INVALID", `ZIP entry ${name} data is outside the file.`);
    }
    const compressed = this.buffer.subarray(dataStart, dataEnd);
    let output: Buffer;
    if (entry.compression === 0) {
      output = Buffer.from(compressed);
    } else {
      try {
        output = zlib.inflateRawSync(compressed, {
          maxOutputLength: Math.max(entry.uncompressed_size, 1),
        });
      } catch {
        throw new ZipLimitError(
          "ZIP_DECOMPRESSION_FAILED",
          `ZIP entry ${name} could not be decompressed safely.`,
        );
      }
    }
    if (output.length !== entry.uncompressed_size) {
      throw new ZipLimitError(
        "ZIP_SIZE_MISMATCH",
        `ZIP entry ${name} size does not match its header.`,
      );
    }
    const expectedCrc = this.buffer.readUInt32LE(local + 14);
    if (crc32(output) !== expectedCrc) {
      throw new ZipLimitError("ZIP_CRC_MISMATCH", `ZIP entry ${name} failed its CRC check.`);
    }
    return output;
  }
}
