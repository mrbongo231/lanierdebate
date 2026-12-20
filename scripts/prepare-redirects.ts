import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadRootEnv } from './env';

export interface RedirectEntry {
  from: string;
  to: string;
  note?: string;
}

export interface RedirectValidation {
  ok: boolean;
  errors: string[];
  lines: string[];
}

/** Paths observed in the Wayback captures and handoff inventory (ARCHIVE_RECOVERY.md). */
export const OBSERVED_LEGACY_PATHS: ReadonlySet<string> = new Set([
  '/',
  '/6th-grade-debate.html',
  '/7th-grade-debate.html',
  '/8th-grade-debate.html',
  '/lanier-speech--debate-resources.html',
  '/tournament-forms.html',
  '/latest-lanier-speech--debate-news',
  '/latest-lanier-speech--debate-news/',
  '/latest-lanier-speech--debate-news/previous/2',
  '/latest-lanier-speech--debate-news/2nd-place-sweeps-pf-semis-close-out-at-austin-hs',
  '/latest-lanier-speech--debate-news/july-04th-2025',
  '/latest-lanier-speech--debate-news/team-6th-graders-shine-at-top-dawg-invitational',
  '/latest-lanier-speech--debate-news/team-returns-to-klein-oak-first-time-since-2019',
  ...MONTHLY_ARCHIVE_PATHS(),
]);

function MONTHLY_ARCHIVE_PATHS(): string[] {
  const monthsByYear: Record<number, string[]> = {
    2015: ['07', '08', '09', '10', '12'],
    2016: ['08'],
    2018: ['08', '09', '10', '11', '12'],
    2019: ['01', '02', '04', '08', '10', '11'],
    2020: ['01', '10', '12'],
    2021: ['01', '02', '03', '10', '11', '12'],
    2022: ['02', '03', '04', '08', '09', '10', '11', '12'],
    2023: ['02', '04', '05', '06', '08', '09', '10', '11', '12'],
    2024: ['01', '02', '04', '06', '08', '09', '10'],
    2025: ['01', '07', '08', '10', '11'],
  };
  const paths: string[] = [];
  for (const [year, months] of Object.entries(monthsByYear)) {
    for (const month of months) paths.push(`/latest-lanier-speech--debate-news/archives/${month}-${year}`);
  }
  return paths;
}

export const MONTHLY_ARCHIVE_COUNT = MONTHLY_ARCHIVE_PATHS().length;

function distFileForPath(distDir: string, pathname: string): string | null {
  const clean = pathname.replace(/^\/+/u, '');
  if (!clean) return resolve(distDir, 'index.html');
  if (pathname.endsWith('/')) {
    const indexFile = resolve(distDir, clean, 'index.html');
    return existsSync(indexFile) ? indexFile : null;
  }
  const direct = resolve(distDir, clean);
  if (existsSync(direct) && !direct.endsWith('/')) {
    try {
      if (existsSync(direct)) return direct;
    } catch {
      // fall through
    }
  }
  const asDir = resolve(distDir, clean, 'index.html');
  if (existsSync(asDir)) return asDir;
  return existsSync(direct) ? direct : null;
}

function hasFragment(html: string, fragment: string): boolean {
  const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`id=["']${escaped}["']`, 'u').test(html);
}

export function validateRedirects(entries: unknown, distDir: string, options: { observedPaths?: ReadonlySet<string> } = {}): RedirectValidation {
  const errors: string[] = [];
  const observed = options.observedPaths ?? OBSERVED_LEGACY_PATHS;
  if (!Array.isArray(entries)) return { ok: false, errors: ['Redirects file must contain an array'], lines: [] };
  const seen = new Set<string>();
  const fromSet = new Set<string>();
  const parsed: RedirectEntry[] = [];

  entries.forEach((raw, index) => {
    const entry = raw as Partial<RedirectEntry>;
    const label = `entry ${index}`;
    if (typeof entry.from !== 'string' || typeof entry.to !== 'string') {
      errors.push(`${label}: from and to must be strings`);
      return;
    }
    const from = entry.from;
    const to = entry.to;
    if (!from.startsWith('/') || from.startsWith('//') || from.includes('?') || from.includes('#') || /\s/u.test(from)) {
      errors.push(`${label}: from "${from}" is not a normalized legacy path`);
    }
    if (from !== '/' && from.endsWith('/')) {
      errors.push(`${label}: from "${from}" should not end with a slash`);
    }
    if (seen.has(from)) errors.push(`${label}: duplicate from path "${from}"`);
    seen.add(from);
    fromSet.add(from);
    if (!observed.has(from)) errors.push(`${label}: from path "${from}" was not observed in the archive inventory`);
    if (!to.startsWith('/') || to.startsWith('//')) errors.push(`${label}: to "${to}" must be an internal path`);
    if (to === from) errors.push(`${label}: "${from}" redirects to itself`);
    parsed.push({ from, to, note: entry.note });
  });

  for (const entry of parsed) {
    const [pathPart, fragment] = entry.to.split('#');
    const targetPath = pathPart || '/';
    if (fromSet.has(targetPath) || fromSet.has(targetPath.replace(/\/$/u, ''))) {
      errors.push(`redirect chain or loop: "${entry.from}" -> "${entry.to}" points at another legacy path`);
    }
    const file = distFileForPath(distDir, targetPath);
    if (!file) {
      errors.push(`missing destination for "${entry.from}" -> "${entry.to}" (no built file for ${targetPath})`);
      continue;
    }
    if (fragment) {
      const html = readFileSync(file, 'utf8');
      if (!hasFragment(html, fragment)) {
        errors.push(`missing fragment #${fragment} for "${entry.from}" -> "${entry.to}"`);
      }
    }
  }

  // Detect longer loops through the destination graph.
  const byFrom = new Map(parsed.map((entry) => [entry.from, entry.to.split('#')[0]!]));
  for (const entry of parsed) {
    let current = entry.to.split('#')[0]!;
    const visited = new Set<string>([entry.from]);
    while (byFrom.has(current)) {
      if (visited.has(current)) {
        errors.push(`redirect loop detected from "${entry.from}"`);
        break;
      }
      visited.add(current);
      current = byFrom.get(current)!;
    }
  }

  const lines = [...parsed]
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((entry) => `${entry.from} ${entry.to} 301`);
  return { ok: errors.length === 0, errors, lines };
}

export function prepareRedirects(options: { root?: string; distDir?: string } = {}): { count: number; outputPath: string } {
  const root = options.root ?? ROOT;
  const distDir = options.distDir ?? resolve(root, 'site/dist');
  if (!existsSync(distDir)) throw new Error(`Build output not found at ${distDir}. Run the Astro build first.`);
  const mapPath = resolve(root, 'migration/approved/redirects.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(mapPath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${mapPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const result = validateRedirects(raw, distDir);
  if (!result.ok) {
    throw new Error(`Redirect map validation failed:\n${result.errors.map((line) => `  ${line}`).join('\n')}`);
  }
  const outputPath = resolve(distDir, '_redirects');
  writeFileSync(outputPath, `${result.lines.join('\n')}\n`, 'utf8');
  return { count: result.lines.length, outputPath };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    loadRootEnv();
    const { count, outputPath } = prepareRedirects();
    console.log(`Wrote ${count} 301 redirect(s) to ${outputPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
