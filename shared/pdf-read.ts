import type { PdfPageFragments, PositionedFragment } from './tournament-pdf.ts';

export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_PAGES = 40;

export const PDF_MESSAGES = {
  extension: 'Choose a PDF file. This file does not have a .pdf extension.',
  empty: 'This PDF is empty. Choose another report or enter the result manually.',
  oversized: 'This PDF is larger than 15 MiB. Upload a smaller report or enter the result manually.',
  signature: 'This file is not a valid PDF. Choose another report or enter the result manually.',
  encrypted: 'This PDF is password-protected. Upload an unlocked copy or enter the result manually.',
  invalid: 'This PDF could not be read. It may be damaged. Choose another report or enter the result manually.',
  tooManyPages: 'This PDF has more than 40 pages. Upload a single report or enter the result manually.',
  noText:
    'This PDF has no selectable text. Upload the original report with selectable text, or enter the result manually.',
} as const;

export type PdfErrorCode =
  | 'extension'
  | 'empty'
  | 'oversized'
  | 'signature'
  | 'encrypted'
  | 'invalid'
  | 'too-many-pages'
  | 'no-text';

export interface PdfError {
  ok: false;
  code: PdfErrorCode;
  message: string;
}

export interface PdfPagesOk {
  ok: true;
  pages: PdfPageFragments[];
}

export type PdfExtractResult = PdfPagesOk | PdfError;

export function pdfError(code: PdfErrorCode): PdfError {
  const map: Record<PdfErrorCode, string> = {
    extension: PDF_MESSAGES.extension,
    empty: PDF_MESSAGES.empty,
    oversized: PDF_MESSAGES.oversized,
    signature: PDF_MESSAGES.signature,
    encrypted: PDF_MESSAGES.encrypted,
    invalid: PDF_MESSAGES.invalid,
    'too-many-pages': PDF_MESSAGES.tooManyPages,
    'no-text': PDF_MESSAGES.noText,
  };
  return { ok: false, code, message: map[code] };
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/** Validate name and size before reading file bytes. */
export function validatePdfMeta(input: { name?: string | null; size?: number | null }): PdfError | null {
  if (input.name && !/\.pdf$/iu.test(input.name)) return pdfError('extension');
  if (typeof input.size === 'number' && input.size > MAX_PDF_BYTES) return pdfError('oversized');
  return null;
}

/** Validate the actual bytes (not the browser MIME string). */
export function validatePdfBytes(bytes: Uint8Array): PdfError | null {
  if (bytes.length === 0) return pdfError('empty');
  if (bytes.length > MAX_PDF_BYTES) return pdfError('oversized');
  if (!hasPdfSignature(bytes)) return pdfError('signature');
  return null;
}

export function validatePdfInput(input: { name?: string | null; size?: number | null; bytes: Uint8Array }): PdfError | null {
  return validatePdfMeta(input) ?? validatePdfBytes(input.bytes);
}

export interface PdfJsLike {
  Util: { transform(m1: number[], m2: number[]): number[] };
  getDocument(params: { data: Uint8Array; isEvalSupported: boolean }): {
    promise: Promise<PdfDocumentLike>;
    destroy?: () => Promise<void>;
  };
}

export interface PdfDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  destroy?: () => Promise<void>;
  cleanup?: () => Promise<void>;
}

export interface PdfPageLike {
  getViewport(params: { scale: number }): { width: number; height: number; transform: number[] };
  getTextContent(): Promise<{
    items: Array<{ str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }>;
    styles?: Record<string, { fontFamily?: string }>;
  }>;
  cleanup?: () => void;
}

function isBoldFont(fontName: string | undefined, fontFamily: string | undefined): boolean {
  const label = `${fontName ?? ''} ${fontFamily ?? ''}`;
  return /bold|black|heavy|semibold|demi/iu.test(label);
}

function isItalicFont(fontName: string | undefined, fontFamily: string | undefined): boolean {
  const label = `${fontName ?? ''} ${fontFamily ?? ''}`;
  return /italic|oblique/iu.test(label);
}

interface RawFontStyle {
  bold: boolean;
  italic: boolean;
}

/**
 * PDF.js gives some embedded fonts opaque names such as g_d0_f1 and a generic
 * sans-serif family, so bold and italic flags are lost. Read the BaseFont names
 * directly from the PDF objects, in load order, to recover those styles.
 */
function rawFontStyles(bytes: Uint8Array): RawFontStyle[] {
  let text: string;
  try {
    text = new TextDecoder('latin1').decode(bytes);
  } catch {
    return [];
  }
  const styles: RawFontStyle[] = [];
  const objectPattern = /\d+\s+0\s+obj\b([\s\S]*?)endobj/g;
  let match: RegExpExecArray | null;
  let lastName = '';
  while ((match = objectPattern.exec(text))) {
    const body = match[1] ?? '';
    if (!/\/Type\s*\/Font\b/u.test(body)) continue;
    const name = /\/BaseFont\s*\/([^\s/>]+)/u.exec(body)?.[1];
    if (!name || name === lastName) continue;
    lastName = name;
    styles.push({
      bold: /bold|black|heavy|semibold|demi/iu.test(name),
      italic: /italic|oblique/iu.test(name),
    });
  }
  return styles;
}

function rawFontIndex(fontName: string | undefined): number | null {
  const match = fontName ? /(?:^|_)f(\d+)$/u.exec(fontName) : null;
  return match ? Number(match[1]) : null;
}

/**
 * Extract positioned text pages using a PDF.js-compatible module.
 * Kept separate from the browser worker wrapper so tests can pass the legacy Node build.
 */
export async function extractPositionedPages(pdfjs: PdfJsLike, bytes: Uint8Array): Promise<PdfExtractResult> {
  const byteError = validatePdfBytes(bytes);
  if (byteError) return byteError;

  const data = new Uint8Array(bytes);
  let task: ReturnType<PdfJsLike['getDocument']> | null = null;
  try {
    task = pdfjs.getDocument({ data, isEvalSupported: false });
    const document = await task.promise;
    if (!document || typeof document.numPages !== 'number' || document.numPages < 1) {
      return pdfError('invalid');
    }
    if (document.numPages > MAX_PDF_PAGES) {
      return pdfError('too-many-pages');
    }
    const pages: PdfPageFragments[] = [];
    const embeddedStyles = rawFontStyles(bytes);
    let hasText = false;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const items: PositionedFragment[] = [];
      for (const item of textContent.items) {
        if (typeof item.str !== 'string' || item.str.trim().length === 0) continue;
        if (!Array.isArray(item.transform)) continue;
        const transform = pdfjs.Util.transform(viewport.transform, item.transform);
        const style = item.fontName && textContent.styles ? textContent.styles[item.fontName] : undefined;
        const index = rawFontIndex(item.fontName);
        const embedded = index !== null ? embeddedStyles[index - 1] : undefined;
        items.push({
          str: item.str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
          width: typeof item.width === 'number' ? item.width : 0,
          height: typeof item.height === 'number' ? item.height : 10,
          bold: embedded?.bold || isBoldFont(item.fontName, style?.fontFamily),
          italic: embedded?.italic || isItalicFont(item.fontName, style?.fontFamily),
        });
      }
      if (items.length > 0) hasText = true;
      pages.push({ width: viewport.width, height: viewport.height, items });
      page.cleanup?.();
    }
    if (!hasText) return pdfError('no-text');
    return { ok: true, pages };
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'PasswordException') return pdfError('encrypted');
    return pdfError('invalid');
  } finally {
    try {
      await task?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
  }
}

/**
 * Browser entry point: lazy-loads PDF.js and its bundled worker on first selection,
 * validates the file, extracts text, and destroys the loading task afterwards.
 * PDF bytes stay in the browser; nothing is uploaded.
 */
export async function readResultsPdfFromFile(file: {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}): Promise<PdfExtractResult> {
  const metaError = validatePdfMeta({ name: file.name, size: file.size });
  if (metaError) return metaError;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return pdfError('invalid');
  }
  const byteError = validatePdfBytes(bytes);
  if (byteError) return byteError;
  try {
    const { getBrowserPdfJs } = await import('./pdfjs-browser.ts');
    const pdfjs = await getBrowserPdfJs();
    return await extractPositionedPages(pdfjs, bytes);
  } catch {
    return pdfError('invalid');
  }
}
