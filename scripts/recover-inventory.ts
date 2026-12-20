import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadRootEnv } from './env';
import { canonicalizeLegacyUrl } from './extract-results';

export interface SourceRow {
  sourceId: string;
  kind: string;
  originalUrl: string;
  replayUrl: string;
  captureAtUtc: string;
  retrievedAtUtc: string;
  httpStatus: string;
  mimeType: string;
  status: string;
  localFile: string;
  notes: string;
}

const CSV_HEADER =
  'sourceId,kind,originalUrl,replayUrl,captureAtUtc,retrievedAtUtc,httpStatus,mimeType,status,localFile,notes';

function csvEscape(value: string): string {
  const text = String(value ?? '');
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
}

export function writeSourcesCsv(rows: SourceRow[], csvPath: string): void {
  const seen = new Set<string>();
  const lines = [CSV_HEADER];
  for (const row of rows) {
    if (seen.has(row.sourceId)) continue;
    seen.add(row.sourceId);
    lines.push(
      [
        row.sourceId,
        row.kind,
        row.originalUrl,
        row.replayUrl,
        row.captureAtUtc,
        row.retrievedAtUtc,
        row.httpStatus,
        row.mimeType,
        row.status,
        row.localFile,
        row.notes,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  mkdirSync(resolve(csvPath, '..'), { recursive: true });
  writeFileSync(csvPath, `${lines.join('\n')}\n`, 'utf8');
}

export function readSourcesCsv(csvPath: string): SourceRow[] {
  if (!existsSync(csvPath)) return [];
  const lines = readFileSync(csvPath, 'utf8').split(/\r?\n/u).filter((line) => line.trim());
  if (!lines.length) return [];
  const header = lines[0]!.split(',');
  const rows: SourceRow[] = [];
  for (const line of lines.slice(1)) {
    // Simple CSV parse with quotes.
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') quoted = false;
        else current += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') {
        cells.push(current);
        current = '';
      } else current += ch;
    }
    cells.push(current);
    const row: Record<string, string> = {};
    header.forEach((name, index) => {
      row[name.trim()] = cells[index] ?? '';
    });
    rows.push(row as unknown as SourceRow);
  }
  return rows;
}

interface CdxRow {
  timestamp?: string;
  original?: string;
  statuscode?: string;
  mimetype?: string;
  digest?: string;
}

function nextSourceNumber(rows: SourceRow[]): number {
  let max = 0;
  for (const row of rows) {
    const match = /^S(\d+)$/u.exec(row.sourceId);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

/** Discover source rows from locally supplied CDX JSON or saved HTML files. No network. */
export function discoverLocalSources(inputPath: string, existing: SourceRow[] = []): SourceRow[] {
  const rows = [...existing];
  const byKey = new Map<string, SourceRow>();
  for (const row of rows) {
    if (row.replayUrl || row.originalUrl) byKey.set(`${row.replayUrl}|${row.originalUrl}`, row);
  }
  let counter = nextSourceNumber(rows);
  const retrievedAtUtc = new Date().toISOString().replace(/\.\d+Z$/u, 'Z');

  const addRow = (partial: Omit<SourceRow, 'sourceId'>) => {
    const key = `${partial.replayUrl}|${partial.originalUrl}`;
    if (byKey.has(key)) return;
    const row: SourceRow = { sourceId: `S${String(counter).padStart(4, '0')}`, ...partial };
    counter += 1;
    rows.push(row);
    byKey.set(key, row);
  };

  const handleCdxFile = (file: string) => {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) return;
      let data = parsed as unknown[];
      let columns = ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'];
      if (Array.isArray(data[0])) {
        columns = (data[0] as string[]).map((value) => String(value));
        data = data.slice(1);
      }
      for (const entry of data) {
        const record: Record<string, string> = {};
        if (Array.isArray(entry)) columns.forEach((name, index) => (record[name] = String((entry as unknown[])[index] ?? '')));
        else Object.assign(record, entry as CdxRow);
        const original = record.original;
        if (!original || !/lanierspeechanddebate\.org/iu.test(original)) continue;
        const timestamp = record.timestamp ?? '';
        const captureAtUtc = timestamp
          ? `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}Z`
          : '';
        const status = record.statuscode === '200' ? 'discovered' : 'partial';
        addRow({
          kind: /\.css(\?|$)|\.js(\?|$)|\.png|\.jpe?g|\.svg|\.woff/iu.test(original) ? 'asset' : 'capture',
          originalUrl: original,
          replayUrl: `https://web.archive.org/web/${timestamp}/${original}`,
          captureAtUtc,
          retrievedAtUtc,
          httpStatus: record.statuscode ?? '',
          mimeType: record.mimetype ?? '',
          status,
          localFile: file,
          notes: 'Imported from local CDX JSON; body not verified by this script.',
        });
      }
    } catch (error) {
      console.warn(`Skipped unreadable CDX file ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleHtmlFile = (file: string) => {
    const html = readFileSync(file, 'utf8');
    const urls = new Set<string>();
    const urlPattern = /https?:\/\/(?:web\.archive\.org\/web\/\d+[a-z_]*\/)?(?:www\.)?lanierspeechanddebate\.org[^"'<>\s)]*/giu;
    for (const match of html.matchAll(urlPattern)) urls.add(match[0]);
    const pathPattern = /(?:href|src)=["']([^"']*(?:lanierspeechanddebate\.org|\/latest-lanier-speech--debate-news|\/[a-z0-9-]+\.html)[^"']*)["']/giu;
    for (const match of html.matchAll(pathPattern)) {
      const value = match[1]!;
      if (/^https?:\/\//iu.test(value)) urls.add(value);
      else if (value.startsWith('/')) urls.add(`http://www.lanierspeechanddebate.org${value}`);
    }
    for (const url of urls) {
      const canonical = canonicalizeLegacyUrl(url);
      if (!canonical) continue;
      const wayback = /^https?:\/\/web\.archive\.org\/web\/(\d+)[a-z_]*\/(.+)$/iu.exec(url);
      const replayUrl = wayback ? `https://web.archive.org/web/${wayback[1]}/${wayback[2]}` : url;
      const timestamp = wayback?.[1] ?? '';
      const captureAtUtc = timestamp
        ? `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}Z`
        : '';
      addRow({
        kind: /\.(css|js|png|jpe?g|svg|woff2?)(\?|$)/iu.test(canonical) ? 'asset' : canonical.includes('/archives/') ? 'archive-month' : 'discovered-link',
        originalUrl: wayback ? wayback[2]! : url,
        replayUrl,
        captureAtUtc,
        retrievedAtUtc,
        httpStatus: '',
        mimeType: '',
        status: 'discovered',
        localFile: file,
        notes: 'Discovered from locally saved HTML; body not verified.',
      });
    }
  };

  const visit = (target: string) => {
    const info = statSync(target);
    if (info.isDirectory()) for (const name of readdirSync(target)) visit(join(target, name));
    else {
      const ext = extname(target).toLowerCase();
      if (ext === '.json') handleCdxFile(target);
      else if (ext === '.html' || ext === '.htm') handleHtmlFile(target);
    }
  };
  visit(inputPath);
  return rows;
}

/** Explicit opt-in remote CDX retrieval (not run during local builds). */
export async function fetchRemoteCdx(fromYear: number, toYear: number, outDir: string): Promise<string[]> {
  const files: string[] = [];
  mkdirSync(outDir, { recursive: true });
  for (let year = fromYear; year <= toYear; year += 1) {
    const params = new URLSearchParams({
      url: 'lanierspeechanddebate.org',
      matchType: 'domain',
      from: String(year),
      to: String(year + 1),
      output: 'json',
      fl: 'timestamp,original,statuscode,mimetype,digest',
      filter: 'statuscode:200',
    });
    const response = await fetch(`https://web.archive.org/cdx/search/cdx?${params.toString()}`, {
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`CDX request failed for ${year}: HTTP ${response.status}`);
    const text = await response.text();
    try {
      JSON.parse(text);
    } catch {
      throw new Error(`CDX response for ${year} was not JSON; log it and retry with smaller ranges.`);
    }
    const file = resolve(outDir, `cdx-${year}.json`);
    writeFileSync(file, text, 'utf8');
    files.push(file);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
  }
  return files;
}

async function main() {
  loadRootEnv();
  const args = process.argv.slice(2);
  const inputArg = (() => {
    const index = args.indexOf('--input');
    return index >= 0 ? args[index + 1] : undefined;
  })();
  const csvPath = resolve(ROOT, 'migration/inventory/sources.csv');
  const existing = readSourcesCsv(csvPath);
  let rows = existing;

  if (args.includes('--remote')) {
    const workDir = resolve(ROOT, '.recovery-work');
    const files = await fetchRemoteCdx(2015, 2026, workDir);
    for (const file of files) rows = discoverLocalSources(file, rows);
  }
  if (inputArg) {
    const inputPath = resolve(process.cwd(), inputArg);
    if (!existsSync(inputPath)) throw new Error(`Input path not found: ${inputPath}`);
    rows = discoverLocalSources(inputPath, rows);
  }
  writeSourcesCsv(rows, csvPath);
  console.log(`Inventory manifest now has ${rows.length} source row(s) -> ${csvPath}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
