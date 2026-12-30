import type { FileSection } from "../file-types.ts";

export interface PdfExtraction {
  sections: FileSection[];
  metadata: Record<string, unknown>;
  warnings: string[];
}

const MAX_PAGES = 500;

function pageText(items: Array<Record<string, unknown>>): string {
  const lines: string[] = [];
  let current = "";
  let lastY: number | null = null;
  for (const item of items) {
    const text = typeof item.str === "string" ? item.str : "";
    if (text.length === 0) {
      if (item.hasEOL === true && current.length > 0) {
        lines.push(current);
        current = "";
      }
      continue;
    }
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const y = typeof transform[5] === "number" ? transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && current.length > 0) {
      lines.push(current);
      current = "";
    }
    if (current.length > 0 && !current.endsWith(" ") && !text.startsWith(" ")) current += " ";
    current += text;
    lastY = y;
    if (item.hasEOL === true) {
      lines.push(current);
      current = "";
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.join("\n");
}

export async function extractPdf(bytes: Buffer, maxChars: number): Promise<PdfExtraction> {
  interface PdfPage {
    getTextContent: (options?: Record<string, unknown>) => Promise<{
      items: Array<Record<string, unknown>>;
    }>;
  }
  interface PdfDocument {
    numPages: number;
    getMetadata: () => Promise<{ info?: Record<string, unknown> }>;
    getPage: (page: number) => Promise<PdfPage>;
    cleanup?: () => Promise<void> | void;
  }
  interface PdfLoadingTask {
    promise: Promise<PdfDocument>;
    destroy?: () => Promise<void> | void;
  }
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as {
    getDocument: (options: Record<string, unknown>) => PdfLoadingTask;
  };
  let loadingTask: PdfLoadingTask | null = null;
  let document: PdfDocument | null = null;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
      stopAtErrors: true,
    });
    document = await loadingTask.promise;
    const metadata: Record<string, unknown> = {
      page_count: document.numPages,
      page_limit: MAX_PAGES,
    };
    try {
      const info = (await document.getMetadata()).info ?? {};
      for (const [key, value] of Object.entries(info)) {
        if (
          typeof value === "string" &&
          [
            "Title",
            "Author",
            "Subject",
            "Keywords",
            "Creator",
            "Producer",
            "CreationDate",
            "ModDate",
          ].includes(key)
        ) {
          metadata[key.toLowerCase()] = value;
        }
      }
    } catch {
      metadata.metadata_available = false;
    }
    const sections: FileSection[] = [];
    const warnings: string[] = [];
    const pageCount = Math.min(document.numPages, MAX_PAGES);
    if (document.numPages > MAX_PAGES) {
      warnings.push(`PDF page extraction stopped at the ${MAX_PAGES}-page limit.`);
    }
    let chars = 0;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      if (chars >= maxChars) {
        warnings.push("PDF extraction reached its bounded text limit.");
        break;
      }
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      const text = pageText(content.items);
      if (text.trim().length === 0) continue;
      const remaining = maxChars - chars;
      const sliced = text.length > remaining ? text.slice(0, remaining) : text;
      sections.push({ label: `Page ${pageNumber}`, text: sliced });
      chars += sliced.length;
    }
    if (sections.length === 0) {
      warnings.push("PDF contains no extractable text. Scanned or image-only PDFs need OCR.");
    }
    return {
      sections,
      metadata: {
        ...metadata,
        text_extracted: sections.length > 0,
        truncated: document.numPages > MAX_PAGES || chars >= maxChars,
      },
      warnings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "PDF parsing failed.";
    if (/password/i.test(message)) throw new Error("PDF_PASSWORD_PROTECTED");
    if (/invalid|format|corrupt|structure/i.test(message)) throw new Error("PDF_INVALID");
    throw new Error(`PDF_PARSE_FAILED: ${message.slice(0, 200)}`);
  } finally {
    if (document?.cleanup) await Promise.resolve(document.cleanup()).catch(() => {});
    if (loadingTask?.destroy) await Promise.resolve(loadingTask.destroy()).catch(() => {});
  }
}
