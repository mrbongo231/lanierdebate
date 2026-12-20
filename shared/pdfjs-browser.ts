// @ts-ignore -- Vite resolves the PDF.js worker URL at build time.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfJsLike } from './pdf-read.ts';

let cached: PdfJsLike | null = null;

/** Lazy-loads PDF.js in the browser and points it at the bundled worker. */
export async function getBrowserPdfJs(): Promise<PdfJsLike> {
  if (cached) return cached;
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  cached = pdfjs as unknown as PdfJsLike;
  return cached;
}
