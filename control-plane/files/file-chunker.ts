import type { FileSection } from "./file-types.ts";

export interface ChunkInput {
  chunk_index: number;
  section_label: string;
  content: string;
}

const DEFAULT_CHUNK_CHARS = 1_800;
const DEFAULT_OVERLAP_CHARS = 200;
const MAX_CHUNKS = 5_000;

export function chunkSections(
  sections: FileSection[],
  options: { chunkChars?: number; overlapChars?: number; maxChunks?: number } = {},
): ChunkInput[] {
  const chunkChars = Math.max(options.chunkChars ?? DEFAULT_CHUNK_CHARS, 400);
  const overlap = Math.min(
    Math.max(options.overlapChars ?? DEFAULT_OVERLAP_CHARS, 0),
    chunkChars - 100,
  );
  const maxChunks = options.maxChunks ?? MAX_CHUNKS;
  const chunks: ChunkInput[] = [];
  for (const section of sections) {
    const text = section.text.trim();
    if (text.length === 0) continue;
    let start = 0;
    while (start < text.length && chunks.length < maxChunks) {
      let end = Math.min(start + chunkChars, text.length);
      if (end < text.length) {
        const boundary = Math.max(
          text.lastIndexOf("\n\n", end),
          text.lastIndexOf(". ", end),
          text.lastIndexOf("\n", end),
        );
        if (boundary > start + Math.floor(chunkChars * 0.55)) end = boundary + 1;
      }
      const content = text.slice(start, end).trim();
      if (content.length > 0) {
        chunks.push({
          chunk_index: chunks.length,
          section_label: section.label,
          content,
        });
      }
      if (end >= text.length) break;
      const next = Math.max(end - overlap, start + 1);
      start = next <= start ? end : next;
    }
    if (chunks.length >= maxChunks) break;
  }
  return chunks;
}
