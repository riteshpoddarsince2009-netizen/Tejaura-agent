export interface MediaMetadataResult {
  metadata: Record<string, unknown>;
  warnings: string[];
}

function readUInt24LE(buffer: Buffer, offset: number): number {
  if (offset + 3 > buffer.length) return 0;
  return buffer[offset]! | (buffer[offset + 1]! << 8) | (buffer[offset + 2]! << 16);
}

function readUInt24BE(buffer: Buffer, offset: number): number {
  if (offset + 3 > buffer.length) return 0;
  return (buffer[offset]! << 16) | (buffer[offset + 1]! << 8) | buffer[offset + 2]!;
}

function readUInt64LE(buffer: Buffer, offset: number): number {
  if (offset + 8 > buffer.length) return 0;
  const value = buffer.readBigUInt64LE(offset);
  return value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(value);
}

function safeFloat(buffer: Buffer, offset: number, size: number): number | null {
  try {
    if (size === 4) return buffer.readFloatBE(offset);
    if (size === 8) return buffer.readDoubleBE(offset);
  } catch {
    return null;
  }
  return null;
}

export function extractPngMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.length < 33 || buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("PNG_INVALID");
  }
  const metadata: Record<string, unknown> = {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bit_depth: buffer[24],
    color_type: buffer[25],
    interlace: buffer[28],
  };
  let cursor = 8;
  let textChunks = 0;
  while (cursor + 12 <= buffer.length && textChunks < 20) {
    const length = buffer.readUInt32BE(cursor);
    const type = buffer.toString("ascii", cursor + 4, cursor + 8);
    if (length > buffer.length || cursor + 12 + length > buffer.length) break;
    if (type === "tEXt" || type === "iTXt") {
      const raw = buffer.subarray(cursor + 8, cursor + 8 + length);
      const separator = raw.indexOf(0);
      if (separator > 0) {
        const key = raw.subarray(0, separator).toString("latin1").slice(0, 80);
        const value = raw
          .subarray(separator + 1)
          .toString("utf8")
          .slice(0, 500);
        if (key && value) metadata[`text_${key.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`] = value;
      }
      textChunks += 1;
    }
    cursor += 12 + length;
    if (type === "IEND") break;
  }
  return { metadata, warnings: [] };
}

function parseExifOrientation(buffer: Buffer, start: number, length: number): number | null {
  const end = Math.min(start + length, buffer.length);
  if (start + 14 > end || buffer.toString("ascii", start, start + 6) !== "Exif\0\0") return null;
  const tiff = start + 6;
  const little = buffer.toString("ascii", tiff, tiff + 2) === "II";
  const read16 = (offset: number): number =>
    little ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
  const read32 = (offset: number): number =>
    little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
  try {
    const ifdOffset = read32(tiff + 4);
    const ifd = tiff + ifdOffset;
    if (ifd + 2 > end) return null;
    const entries = read16(ifd);
    for (let index = 0; index < Math.min(entries, 100); index += 1) {
      const entry = ifd + 2 + index * 12;
      if (entry + 12 > end) break;
      if (read16(entry) === 0x0112) return read16(entry + 8);
    }
  } catch {
    return null;
  }
  return null;
}

export function extractJpegMetadata(buffer: Buffer): MediaMetadataResult {
  let cursor = 2;
  const metadata: Record<string, unknown> = {};
  const warnings: string[] = [];
  let orientation: number | null = null;
  while (cursor + 4 <= buffer.length) {
    if (buffer[cursor] !== 0xff) {
      cursor += 1;
      continue;
    }
    while (buffer[cursor] === 0xff) cursor += 1;
    const marker = buffer[cursor];
    cursor += 1;
    if (marker === undefined) break;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (cursor + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(cursor);
    if (length < 2 || cursor + length > buffer.length) break;
    if (marker === 0xe1 && orientation === null) {
      orientation = parseExifOrientation(buffer, cursor + 2, length - 2);
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (cursor + 7 <= buffer.length) {
        metadata.height = buffer.readUInt16BE(cursor + 3);
        metadata.width = buffer.readUInt16BE(cursor + 5);
        metadata.components = buffer[cursor + 7];
        metadata.progressive = marker === 0xc2;
      }
      break;
    }
    cursor += length;
  }
  if (typeof metadata.width !== "number" || typeof metadata.height !== "number") {
    throw new Error("JPEG_INVALID");
  }
  if (orientation !== null) metadata.orientation = orientation;
  warnings.push("EXIF metadata extraction is limited to orientation and image dimensions.");
  return { metadata, warnings };
}

export function extractGifMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.length < 13) throw new Error("GIF_INVALID");
  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);
  let frames = 0;
  let cursor = 13;
  const globalTable = (buffer[10]! & 0x80) !== 0 ? 3 * 2 ** ((buffer[10]! & 0x07) + 1) : 0;
  cursor += globalTable;
  while (cursor < buffer.length && frames < 10_000) {
    const block = buffer[cursor];
    if (block === undefined) break;
    if (block === 0x3b) break;
    if (block === 0x21) {
      cursor += 2;
      while (cursor < buffer.length) {
        const size = buffer[cursor]!;
        cursor += 1;
        if (size === 0) break;
        cursor += size;
      }
      continue;
    }
    if (block === 0x2c) {
      frames += 1;
      if (cursor + 10 > buffer.length) break;
      const localFlags = buffer[cursor + 9]!;
      cursor += 10;
      if ((localFlags & 0x80) !== 0) cursor += 3 * 2 ** ((localFlags & 0x07) + 1);
      cursor += 1;
      while (cursor < buffer.length) {
        const size = buffer[cursor]!;
        cursor += 1;
        if (size === 0) break;
        cursor += size;
      }
      continue;
    }
    break;
  }
  return {
    metadata: { width, height, frame_count: frames, animated: frames > 1 },
    warnings: frames === 0 ? ["GIF frame count could not be determined."] : [],
  };
}

export function extractWebpMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.length < 30 || buffer.toString("ascii", 0, 4) !== "RIFF")
    throw new Error("WEBP_INVALID");
  const chunk = buffer.toString("ascii", 12, 16);
  const metadata: Record<string, unknown> = { container: "RIFF/WEBP", chunk };
  if (chunk === "VP8X") {
    const flags = buffer[20] ?? 0;
    metadata.width = readUInt24LE(buffer, 24) + 1;
    metadata.height = readUInt24LE(buffer, 27) + 1;
    metadata.animated = (flags & 0x02) !== 0;
    metadata.alpha = (flags & 0x10) !== 0;
  } else if (chunk === "VP8 ") {
    if (buffer.length < 40) throw new Error("WEBP_INVALID");
    metadata.width = buffer.readUInt16LE(26) & 0x3fff;
    metadata.height = buffer.readUInt16LE(28) & 0x3fff;
  } else if (chunk === "VP8L") {
    if (buffer.length < 25) throw new Error("WEBP_INVALID");
    const bits = buffer.readUInt32LE(21);
    metadata.width = (bits & 0x3fff) + 1;
    metadata.height = ((bits >>> 14) & 0x3fff) + 1;
    metadata.alpha = ((bits >>> 28) & 1) === 1;
  } else {
    throw new Error("WEBP_UNSUPPORTED_CHUNK");
  }
  return { metadata, warnings: [] };
}

export function extractWavMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("WAV_INVALID");
  }
  let cursor = 12;
  const metadata: Record<string, unknown> = {};
  while (cursor + 8 <= buffer.length) {
    const id = buffer.toString("ascii", cursor, cursor + 4);
    const size = buffer.readUInt32LE(cursor + 4);
    const dataStart = cursor + 8;
    if (dataStart + size > buffer.length) break;
    if (id === "fmt " && size >= 16) {
      metadata.audio_format = buffer.readUInt16LE(dataStart);
      metadata.channels = buffer.readUInt16LE(dataStart + 2);
      metadata.sample_rate = buffer.readUInt32LE(dataStart + 4);
      metadata.byte_rate = buffer.readUInt32LE(dataStart + 8);
      metadata.bits_per_sample = buffer.readUInt16LE(dataStart + 14);
    } else if (id === "data") {
      metadata.data_bytes = size;
      if (typeof metadata.byte_rate === "number" && metadata.byte_rate > 0) {
        const duration = size / metadata.byte_rate;
        metadata.duration_seconds = Math.round(duration * 1000) / 1000;
      }
    }
    cursor = dataStart + size + (size % 2);
  }
  if (typeof metadata.sample_rate !== "number") throw new Error("WAV_INVALID");
  return { metadata, warnings: [] };
}

export function extractFlacMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.toString("ascii", 0, 4) !== "fLaC" || buffer.length < 42)
    throw new Error("FLAC_INVALID");
  const type = buffer[4]! & 0x7f;
  if (type !== 0) throw new Error("FLAC_STREAMINFO_MISSING");
  const length = readUInt24BE(buffer, 5);
  if (length < 34 || buffer.length < 8 + 34) throw new Error("FLAC_INVALID");
  const start = 8;
  let bitOffset = start * 8;
  const take = (bits: number): number => {
    let value = 0;
    for (let index = 0; index < bits; index += 1) {
      const byteIndex = Math.floor(bitOffset / 8);
      const bitIndex = 7 - (bitOffset % 8);
      value = (value << 1) | ((buffer[byteIndex]! >> bitIndex) & 1);
      bitOffset += 1;
    }
    return value;
  };
  take(16);
  take(16);
  take(24);
  take(24);
  const sampleRate = take(20);
  const channels = take(3) + 1;
  const bitsPerSample = take(5) + 1;
  const totalSamples = take(36);
  return {
    metadata: {
      sample_rate: sampleRate,
      channels,
      bits_per_sample: bitsPerSample,
      total_samples: totalSamples,
      duration_seconds:
        sampleRate > 0 ? Math.round((totalSamples / sampleRate) * 1000) / 1000 : null,
    },
    warnings: [],
  };
}

function id3Text(buffer: Buffer, encoding: number, start: number, end: number): string {
  if (start >= end) return "";
  try {
    if (encoding === 0)
      return buffer.subarray(start, end).toString("latin1").replace(/\0+$/g, "").trim();
    if (encoding === 3)
      return buffer.subarray(start, end).toString("utf8").replace(/\0+$/g, "").trim();
    if (encoding === 1 || encoding === 2) {
      const content = buffer.subarray(start, end);
      if (content[0] === 0xff && content[1] === 0xfe) {
        return content.subarray(2).toString("utf16le").replace(/\0+$/g, "").trim();
      }
      if (content[0] === 0xfe && content[1] === 0xff) {
        const swapped = Buffer.from(content.subarray(2));
        swapped.swap16();
        return swapped.toString("utf16le").replace(/\0+$/g, "").trim();
      }
      return content.toString("utf16le").replace(/\0+$/g, "").trim();
    }
  } catch {
    return "";
  }
  return "";
}

function parseId3(buffer: Buffer): { metadata: Record<string, unknown>; audioStart: number } {
  const metadata: Record<string, unknown> = {};
  if (buffer.toString("ascii", 0, 3) !== "ID3" || buffer.length < 10)
    return { metadata, audioStart: 0 };
  const major = buffer[3]!;
  const size =
    ((buffer[6]! & 0x7f) << 21) |
    ((buffer[7]! & 0x7f) << 14) |
    ((buffer[8]! & 0x7f) << 7) |
    (buffer[9]! & 0x7f);
  const end = Math.min(10 + size, buffer.length);
  let cursor = 10;
  const frameHeader = major === 2 ? 6 : 10;
  const idLength = major === 2 ? 3 : 4;
  while (cursor + frameHeader <= end) {
    const id = buffer.toString("ascii", cursor, cursor + idLength);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const frameSize =
      major === 2
        ? (buffer[cursor + 3]! << 16) | (buffer[cursor + 4]! << 8) | buffer[cursor + 5]!
        : major === 4
          ? ((buffer[cursor + 4]! & 0x7f) << 21) |
            ((buffer[cursor + 5]! & 0x7f) << 14) |
            ((buffer[cursor + 6]! & 0x7f) << 7) |
            (buffer[cursor + 7]! & 0x7f)
          : buffer.readUInt32BE(cursor + 4);
    if (frameSize <= 0 || cursor + frameHeader + frameSize > end) break;
    const data = cursor + frameHeader;
    const key =
      id === "TIT2" || id === "TT2"
        ? "title"
        : id === "TPE1" || id === "TP1"
          ? "artist"
          : id === "TALB" || id === "TAL"
            ? "album"
            : id === "TDRC" || id === "TYER"
              ? "year"
              : id === "TRCK" || id === "TRK"
                ? "track"
                : null;
    if (key) {
      const value = id3Text(buffer, buffer[data]!, data + 1, data + frameSize);
      if (value) metadata[key] = value.slice(0, 500);
    }
    cursor += frameHeader + frameSize;
  }
  return { metadata, audioStart: end };
}

function findMp3Frame(buffer: Buffer, start: number): number {
  for (let index = start; index + 4 <= Math.min(buffer.length, start + 65_536); index += 1) {
    if (buffer[index] === 0xff && (buffer[index + 1]! & 0xe0) === 0xe0) {
      const version = (buffer[index + 1]! >> 3) & 0x03;
      const layer = (buffer[index + 1]! >> 1) & 0x03;
      const bitrateIndex = (buffer[index + 2]! >> 4) & 0x0f;
      const sampleIndex = (buffer[index + 2]! >> 2) & 0x03;
      if (
        version !== 1 &&
        layer !== 0 &&
        bitrateIndex !== 0 &&
        bitrateIndex !== 15 &&
        sampleIndex !== 3
      ) {
        return index;
      }
    }
  }
  return -1;
}

const MP3_BITRATES: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

export function extractMp3Metadata(buffer: Buffer): MediaMetadataResult {
  const { metadata, audioStart } = parseId3(buffer);
  const frameStart = findMp3Frame(buffer, audioStart);
  const warnings: string[] = [];
  if (frameStart < 0) throw new Error("MP3_FRAME_NOT_FOUND");
  const version = (buffer[frameStart + 1]! >> 3) & 0x03;
  const layerBits = (buffer[frameStart + 1]! >> 1) & 0x03;
  const layer = layerBits === 3 ? 1 : layerBits === 2 ? 2 : 3;
  const bitrateIndex = (buffer[frameStart + 2]! >> 4) & 0x0f;
  const sampleIndex = (buffer[frameStart + 2]! >> 2) & 0x03;
  const channelMode = (buffer[frameStart + 3]! >> 6) & 0x03;
  const versionKey = version === 3 ? "1" : "2";
  const bitrate = MP3_BITRATES[`${versionKey}-${layer}`]?.[bitrateIndex] ?? 0;
  const sampleRate = MP3_SAMPLE_RATES[version]?.[sampleIndex] ?? 0;
  metadata.version = version === 3 ? "MPEG-1" : version === 2 ? "MPEG-2" : "MPEG-2.5";
  metadata.layer = layer;
  metadata.bitrate_kbps = bitrate;
  metadata.sample_rate = sampleRate;
  metadata.channels = channelMode === 3 ? 1 : 2;
  if (bitrate > 0) {
    metadata.duration_seconds =
      Math.round((((buffer.length - frameStart) * 8) / (bitrate * 1000)) * 1000) / 1000;
    metadata.duration_estimated = true;
    warnings.push(
      "MP3 duration is estimated from the first frame bitrate and may be inaccurate for VBR audio.",
    );
  }
  return { metadata, warnings };
}

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

export function extractAacMetadata(buffer: Buffer): MediaMetadataResult {
  let cursor = buffer.toString("ascii", 0, 3) === "ID3" ? parseId3(buffer).audioStart : 0;
  let frames = 0;
  let samples = 0;
  let sampleRate = 0;
  let channels = 0;
  while (cursor + 7 <= buffer.length && frames < 100_000) {
    if (buffer[cursor] !== 0xff || (buffer[cursor + 1]! & 0xf6) !== 0xf0) {
      cursor += 1;
      continue;
    }
    const sampleIndex = (buffer[cursor + 2]! >> 2) & 0x0f;
    const channelConfig = ((buffer[cursor + 2]! & 0x01) << 2) | ((buffer[cursor + 3]! >> 6) & 0x03);
    const frameLength =
      ((buffer[cursor + 3]! & 0x03) << 11) |
      (buffer[cursor + 4]! << 3) |
      ((buffer[cursor + 5]! >> 5) & 0x07);
    if (frameLength < 7) break;
    sampleRate = AAC_SAMPLE_RATES[sampleIndex] ?? 0;
    channels = channelConfig === 0 ? 0 : channelConfig;
    samples += 1024;
    frames += 1;
    cursor += frameLength;
  }
  if (frames === 0 || sampleRate === 0) throw new Error("AAC_INVALID");
  return {
    metadata: {
      sample_rate: sampleRate,
      channels,
      frame_count: frames,
      duration_seconds: Math.round((samples / sampleRate) * 1000) / 1000,
      duration_estimated: false,
    },
    warnings: [],
  };
}

export function extractOggMetadata(buffer: Buffer): MediaMetadataResult {
  if (buffer.toString("ascii", 0, 4) !== "OggS") throw new Error("OGG_INVALID");
  const metadata: Record<string, unknown> = { container: "Ogg" };
  let sampleRate = 0;
  let preSkip = 0;
  let codec = "unknown";
  const packet = buffer.indexOf(Buffer.from([0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]));
  if (packet >= 0 && packet + 16 <= buffer.length) {
    codec = "Vorbis";
    metadata.channels = buffer[packet + 11];
    sampleRate = buffer.readUInt32LE(packet + 12);
    metadata.bitrate_nominal = buffer.readInt32LE(packet + 20);
  } else {
    const opus = buffer.indexOf(Buffer.from("OpusHead"));
    if (opus >= 0 && opus + 19 <= buffer.length) {
      codec = "Opus";
      metadata.channels = buffer[opus + 9];
      preSkip = buffer.readUInt16LE(opus + 10);
      sampleRate = buffer.readUInt32LE(opus + 12) || 48000;
      metadata.original_sample_rate = sampleRate;
    }
  }
  let lastGranule = 0;
  let search = buffer.length - 4;
  while (search >= 0) {
    const index = buffer.lastIndexOf(Buffer.from("OggS"), search);
    if (index < 0) break;
    if (index + 14 <= buffer.length) {
      lastGranule = readUInt64LE(buffer, index + 6);
      break;
    }
    search = index - 1;
  }
  metadata.codec = codec;
  metadata.sample_rate = sampleRate;
  metadata.granule_position = lastGranule;
  if (sampleRate > 0 && lastGranule > preSkip) {
    metadata.duration_seconds = Math.round(((lastGranule - preSkip) / sampleRate) * 1000) / 1000;
  }
  return { metadata, warnings: codec === "unknown" ? ["Ogg codec was not recognized."] : [] };
}

interface Mp4Box {
  type: string;
  start: number;
  data: number;
  end: number;
}

function readMp4Boxes(buffer: Buffer, start: number, end: number, limit = 10_000): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let cursor = start;
  while (cursor + 8 <= end && boxes.length < limit) {
    let size = buffer.readUInt32BE(cursor);
    const type = buffer.toString("ascii", cursor + 4, cursor + 8);
    let header = 8;
    if (size === 1) {
      if (cursor + 16 > end) break;
      const large = buffer.readBigUInt64BE(cursor + 8);
      size = large > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(large);
      header = 16;
    } else if (size === 0) {
      size = end - cursor;
    }
    if (size < header || cursor + size > end) break;
    boxes.push({ type, start: cursor, data: cursor + header, end: cursor + size });
    cursor += size;
  }
  return boxes;
}

function mp4Child(buffer: Buffer, box: Mp4Box, type: string): Mp4Box | null {
  return readMp4Boxes(buffer, box.data, box.end).find((child) => child.type === type) ?? null;
}

function mp4Handler(buffer: Buffer, trak: Mp4Box): string | null {
  const mdia = mp4Child(buffer, trak, "mdia");
  if (!mdia) return null;
  const hdlr = mp4Child(buffer, mdia, "hdlr");
  if (!hdlr || hdlr.data + 12 > hdlr.end) return null;
  return buffer.toString("ascii", hdlr.data + 8, hdlr.data + 12);
}

function mp4TimescaleDuration(
  buffer: Buffer,
  box: Mp4Box,
): { timescale: number; duration: number } | null {
  if (box.data + 4 > box.end) return null;
  const version = buffer[box.data]!;
  try {
    if (version === 1) {
      const timescale = buffer.readUInt32BE(box.data + 20);
      const duration = readUInt64LE(buffer, box.data + 24);
      return { timescale, duration };
    }
    const timescale = buffer.readUInt32BE(box.data + 12);
    const duration = buffer.readUInt32BE(box.data + 16);
    return { timescale, duration };
  } catch {
    return null;
  }
}

export function extractMp4Metadata(buffer: Buffer): MediaMetadataResult {
  const top = readMp4Boxes(buffer, 0, buffer.length);
  const ftyp = top.find((box) => box.type === "ftyp");
  const moov = top.find((box) => box.type === "moov");
  if (!moov) throw new Error("MP4_MOOV_MISSING");
  const metadata: Record<string, unknown> = {
    brand:
      ftyp && ftyp.data + 4 <= ftyp.end
        ? buffer.toString("ascii", ftyp.data, ftyp.data + 4).trim()
        : null,
  };
  const mvhd = mp4Child(buffer, moov, "mvhd");
  if (mvhd) {
    const timing = mp4TimescaleDuration(buffer, mvhd);
    if (timing) {
      metadata.timescale = timing.timescale;
      metadata.duration_seconds =
        timing.timescale > 0
          ? Math.round((timing.duration / timing.timescale) * 1000) / 1000
          : null;
    }
  }
  const tracks = readMp4Boxes(buffer, moov.data, moov.end).filter((box) => box.type === "trak");
  const trackMetadata: Array<Record<string, unknown>> = [];
  let hasVideo = false;
  let hasAudio = false;
  for (const trak of tracks.slice(0, 32)) {
    const handler = mp4Handler(buffer, trak);
    const tkhd = mp4Child(buffer, trak, "tkhd");
    const mdia = mp4Child(buffer, trak, "mdia");
    const mdhd = mdia ? mp4Child(buffer, mdia, "mdhd") : null;
    const timing = mdhd ? mp4TimescaleDuration(buffer, mdhd) : null;
    const track: Record<string, unknown> = {
      handler,
      duration_seconds:
        timing && timing.timescale > 0
          ? Math.round((timing.duration / timing.timescale) * 1000) / 1000
          : null,
    };
    if (tkhd && tkhd.end - tkhd.data >= 8) {
      track.width = Math.round(buffer.readUInt32BE(tkhd.end - 8) / 65536);
      track.height = Math.round(buffer.readUInt32BE(tkhd.end - 4) / 65536);
    }
    if (handler === "vide") {
      hasVideo = true;
      if (typeof track.width === "number" && track.width > 0) metadata.width = track.width;
      if (typeof track.height === "number" && track.height > 0) metadata.height = track.height;
    }
    if (handler === "soun") hasAudio = true;
    trackMetadata.push(track);
  }
  metadata.track_count = tracks.length;
  metadata.tracks = trackMetadata;
  metadata.has_video = hasVideo;
  metadata.has_audio = hasAudio;
  return {
    metadata,
    warnings: hasVideo
      ? [
          "Video frame extraction, audio extraction and transcription require ffmpeg, which is not installed.",
        ]
      : [],
  };
}

function readEbmlVint(
  buffer: Buffer,
  offset: number,
  lengthMask: boolean,
): { value: number; length: number } | null {
  if (offset >= buffer.length) return null;
  const first = buffer[offset]!;
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buffer.length) return null;
  let value = lengthMask ? first & (mask - 1) : first;
  for (let index = 1; index < length; index += 1) value = value * 256 + buffer[offset + index]!;
  return { value, length };
}

function readEbmlId(buffer: Buffer, offset: number): { id: number; length: number } | null {
  if (offset >= buffer.length) return null;
  const first = buffer[offset]!;
  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > buffer.length) return null;
  let id = 0;
  for (let index = 0; index < length; index += 1) id = id * 256 + buffer[offset + index]!;
  return { id, length };
}

const EBML_MASTERS = new Set([
  0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0xe1, 0x1254c367, 0x1f43b675,
]);

function parseEbmlMetadata(
  buffer: Buffer,
  start: number,
  end: number,
  metadata: Record<string, unknown>,
  depth: number,
): void {
  if (depth > 8) return;
  let cursor = start;
  let elements = 0;
  while (cursor < end && elements < 100_000) {
    const idInfo = readEbmlId(buffer, cursor);
    if (!idInfo) return;
    const sizeInfo = readEbmlVint(buffer, cursor + idInfo.length, true);
    if (!sizeInfo) return;
    const dataStart = cursor + idInfo.length + sizeInfo.length;
    const dataEnd = dataStart + sizeInfo.value;
    if (dataEnd > end) return;
    const id = idInfo.id;
    if (EBML_MASTERS.has(id)) {
      if (id !== 0x1f43b675) {
        if (id === 0xae) {
          const track: Record<string, unknown> = {};
          parseEbmlMetadata(buffer, dataStart, dataEnd, track, depth + 1);
          const tracks = Array.isArray(metadata.tracks) ? (metadata.tracks as unknown[]) : [];
          tracks.push(track);
          metadata.tracks = tracks;
        } else {
          parseEbmlMetadata(buffer, dataStart, dataEnd, metadata, depth + 1);
        }
      }
    } else if (id === 0x2ad7b1) {
      metadata.timecode_scale_ns = Number(readVariableUInt(buffer, dataStart, dataEnd) ?? 0);
    } else if (id === 0x4489) {
      const value = safeFloat(buffer, dataStart, dataEnd - dataStart);
      if (value !== null) metadata.duration_raw = value;
    } else if (id === 0x7ba9) {
      metadata.title = buffer.subarray(dataStart, dataEnd).toString("utf8").slice(0, 500);
    } else if (id === 0x4d80) {
      metadata.muxing_app = buffer.subarray(dataStart, dataEnd).toString("utf8").slice(0, 200);
    } else if (id === 0x5741) {
      metadata.writing_app = buffer.subarray(dataStart, dataEnd).toString("utf8").slice(0, 200);
    } else if (id === 0x83) {
      metadata.track_type = Number(readVariableUInt(buffer, dataStart, dataEnd) ?? 0);
    } else if (id === 0x86) {
      metadata.codec_id = buffer.subarray(dataStart, dataEnd).toString("ascii").slice(0, 100);
    } else if (id === 0xb0) {
      metadata.pixel_width = Number(readVariableUInt(buffer, dataStart, dataEnd) ?? 0);
    } else if (id === 0xba) {
      metadata.pixel_height = Number(readVariableUInt(buffer, dataStart, dataEnd) ?? 0);
    } else if (id === 0xb5) {
      const value = safeFloat(buffer, dataStart, dataEnd - dataStart);
      if (value !== null) metadata.sampling_frequency = value;
    } else if (id === 0x9f) {
      metadata.channels = Number(readVariableUInt(buffer, dataStart, dataEnd) ?? 0);
    }
    cursor = dataEnd;
    elements += 1;
  }
}

function readVariableUInt(buffer: Buffer, start: number, end: number): number | null {
  if (end <= start || end - start > 8) return null;
  let value = 0;
  for (let index = start; index < end; index += 1) value = value * 256 + buffer[index]!;
  return value;
}

export function extractWebmMetadata(buffer: Buffer, format: "WEBM" | "MKV"): MediaMetadataResult {
  if (buffer.length < 4 || buffer.readUInt32BE(0) !== 0x1a45dfa3) throw new Error("WEBM_INVALID");
  const metadata: Record<string, unknown> = { container: format };
  parseEbmlMetadata(buffer, 0, buffer.length, metadata, 0);
  const scale =
    typeof metadata.timecode_scale_ns === "number" ? metadata.timecode_scale_ns : 1_000_000;
  if (typeof metadata.duration_raw === "number") {
    metadata.duration_seconds = Math.round(((metadata.duration_raw * scale) / 1e9) * 1000) / 1000;
  }
  const tracks = Array.isArray(metadata.tracks)
    ? (metadata.tracks as Array<Record<string, unknown>>)
    : [];
  const videoTrack = tracks.find((track) => track.track_type === 1);
  metadata.has_video = Boolean(videoTrack);
  metadata.has_audio = tracks.some((track) => track.track_type === 2);
  if (videoTrack) {
    metadata.width = videoTrack.pixel_width ?? null;
    metadata.height = videoTrack.pixel_height ?? null;
  }
  metadata.track_count = tracks.length;
  return {
    metadata,
    warnings: [
      "Matroska/WebM parsing is bounded and metadata-only; frame extraction and transcription are not implemented.",
    ],
  };
}
