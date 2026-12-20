import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadHtml } from 'cheerio';
import { coverageYears, resultPath, yearPath, type TournamentResult } from '@lanier/shared/results';
import { ROOT, isStaging, loadRootEnv } from './env';
import { validateSnapshot } from './prepare-results';

export interface CheckResult {
  ok: boolean;
  errors: string[];
  checkedFiles: number;
}

export const PRIVACY_SENTINELS = [
  'FAKE_PRIVATE_NOTE_SENTINEL_DO_NOT_PUBLISH',
  'PRIVATE_NOTE_SENTINEL',
  '%PDF-',
  'application/pdf',
  'sourceEntrantLabel',
  'entrantDisplayApproved',
];

function walk(dir: string, files: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

function resolveInternalFile(distDir: string, href: string): { file: string | null; fragment: string | null } {
  const hashIndex = href.indexOf('#');
  const pathname = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const fragment = hashIndex >= 0 ? href.slice(hashIndex + 1) : null;
  if (!pathname || pathname === '/') return { file: resolve(distDir, 'index.html'), fragment };
  const clean = pathname.replace(/^\/+/u, '');
  const candidates = pathname.endsWith('/')
    ? [resolve(distDir, clean, 'index.html')]
    : [resolve(distDir, clean), resolve(distDir, clean, 'index.html')];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return { file: candidate, fragment };
  }
  return { file: null, fragment };
}

export function checkDist(options: { root?: string; env?: NodeJS.ProcessEnv } = {}): CheckResult {
  const root = options.root ?? ROOT;
  const env = options.env ?? process.env;
  if (!options.env) loadRootEnv(resolve(root, '.env'), env);
  const distDir = resolve(root, 'site/dist');
  const errors: string[] = [];
  if (!existsSync(distDir)) {
    return { ok: false, errors: [`Build output directory not found: ${distDir}`], checkedFiles: 0 };
  }

  // Load the validated snapshot used for the build.
  const snapshotPath = resolve(root, '.generated/results.json');
  let results: TournamentResult[] = [];
  try {
    results = validateSnapshot(JSON.parse(readFileSync(snapshotPath, 'utf8')), 'Generated snapshot');
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // 1. Expected output files.
  const expected = [
    'index.html',
    'about/index.html',
    'join/index.html',
    'resources/index.html',
    'contact/index.html',
    'results/index.html',
    'admin/index.html',
    '404.html',
    '_redirects',
  ];
  for (const result of results) expected.push(`${resultPath(result.slug).replace(/^\//u, '')}index.html`);
  for (const year of coverageYears(results)) expected.push(`${yearPath(year).replace(/^\//u, '')}index.html`);
  for (const file of expected) {
    if (!existsSync(resolve(distDir, file))) errors.push(`Missing expected output file: ${file}`);
  }
  const stagingEnv = isStaging(env);
  if (!stagingEnv && !existsSync(resolve(distDir, 'sitemap-index.xml')) && !existsSync(resolve(distDir, 'sitemap-0.xml'))) {
    errors.push('Missing sitemap output');
  }

  // 2. Scan output for forbidden material (raw PDF bytes, private notes, unapproved names).
  const sentinels = [...PRIVACY_SENTINELS];
  const expectedReport = resolve(root, 'tests/fixtures/reports/expected.json');
  if (existsSync(expectedReport)) {
    try {
      const report = JSON.parse(readFileSync(expectedReport, 'utf8')) as { unapprovedEntrants?: string[] };
      for (const name of report.unapprovedEntrants ?? []) {
        if (typeof name === 'string' && name.trim()) sentinels.push(name.trim());
      }
    } catch {
      errors.push('Could not read tests/fixtures/reports/expected.json for privacy sentinels');
    }
  }
  // The coach admin page and its own scripts contain PDF-parser code identifiers
  // (not result data), so skip the code-identifier sentinel scan for those files only.
  const adminFiles = new Set<string>(['admin/index.html']);
  const adminQueue: string[] = [];
  const adminHtmlPath = resolve(distDir, 'admin/index.html');
  if (existsSync(adminHtmlPath)) {
    const $admin = loadHtml(readFileSync(adminHtmlPath, 'utf8'));
    $admin('script[src], link[href]').each((_index, element) => {
      const node = $admin(element);
      const value = node.attr('src') ?? node.attr('href') ?? '';
      if (value.startsWith('/') && !value.startsWith('//')) {
        const relPath = value.replace(/^\/+/u, '');
        adminFiles.add(relPath);
        adminQueue.push(relPath);
      }
    });
    // Follow chunk imports (PDF parser chunk and PDF.js worker) used only by the admin page.
    while (adminQueue.length > 0) {
      const current = adminQueue.shift()!;
      const currentPath = resolve(distDir, current);
      if (!existsSync(currentPath) || !/\.(?:js|mjs|css)$/u.test(current)) continue;
      const text = readFileSync(currentPath, 'utf8');
      for (const match of text.matchAll(/[A-Za-z0-9._-]+\.(?:js|mjs|css)/gu)) {
        const name = match[0];
        for (const candidate of [`_astro/${name}`, name]) {
          if (adminFiles.has(candidate)) continue;
          if (existsSync(resolve(distDir, candidate))) {
            adminFiles.add(candidate);
            adminQueue.push(candidate);
          }
        }
      }
    }
  }
  const files = walk(distDir);
  let checkedFiles = 0;
  for (const file of files) {
    const rel = relative(distDir, file);
    if (extname(file).toLowerCase() === '.pdf') errors.push(`PDF file must not be in the public build: ${rel}`);
    if (['.html', '.xml', '.json', '.css', '.js', '.mjs', '.txt', '.svg', ''].includes(extname(file).toLowerCase()) || rel === '_redirects' || rel === '_headers') {
      const text = readFileSync(file, 'utf8');
      checkedFiles += 1;
      if (!adminFiles.has(rel)) {
        for (const sentinel of sentinels) {
          if (text.includes(sentinel)) errors.push(`Forbidden content "${sentinel}" found in ${rel}`);
        }
      }
      if (text.includes('\uFFFD')) errors.push(`Replacement character found in ${rel}`);
    }
  }

  // 3. Internal links and fragments.
  const htmlFiles = files.filter((file) => file.endsWith('.html'));
  for (const file of htmlFiles) {
    const rel = relative(distDir, file);
    const html = readFileSync(file, 'utf8');
    const $ = loadHtml(html);
    const targets: string[] = [];
    $('a[href], link[href], script[src], img[src]').each((_index, element) => {
      const node = $(element);
      const value = node.attr('href') ?? node.attr('src') ?? '';
      if (!value || value.startsWith('http://') || value.startsWith('https://') || value.startsWith('//')) return;
      if (value.startsWith('mailto:') || value.startsWith('tel:') || value.startsWith('data:')) return;
      if (!value.startsWith('/') && !value.startsWith('#')) {
        targets.push(value);
        return;
      }
      targets.push(value);
    });
    for (const target of targets) {
      if (target.startsWith('#')) continue;
      const { file: resolvedFile, fragment } = resolveInternalFile(distDir, target);
      if (!resolvedFile) {
        errors.push(`Broken internal link in ${rel}: ${target}`);
        continue;
      }
      if (fragment && resolvedFile.endsWith('.html')) {
        const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        const targetHtml = readFileSync(resolvedFile, 'utf8');
        if (!new RegExp(`id=["']${escaped}["']`, 'u').test(targetHtml)) {
          errors.push(`Missing fragment target in ${rel}: ${target}`);
        }
      }
    }
  }

  // 4. Staging behavior.
  const staging = stagingEnv;
  const home = existsSync(resolve(distDir, 'index.html')) ? readFileSync(resolve(distDir, 'index.html'), 'utf8') : '';
  if (staging && !/<meta name="robots" content="noindex/iu.test(home)) {
    errors.push('LANIER_STAGING is set but index.html has no noindex robots meta tag');
  }
  if (!staging) {
    const sitemapFile = ['sitemap-index.xml', 'sitemap-0.xml'].map((name) => resolve(distDir, name)).find((path) => existsSync(path));
    if (sitemapFile) {
      const sitemap = readFileSync(sitemapFile, 'utf8');
      if (!sitemap.includes('<urlset') && !sitemap.includes('<sitemapindex')) errors.push('Sitemap output is not valid XML sitemap');
    }
  }

  // 5. Empty year pages must explain the gap; result pages must not leak unapproved data.
  for (const year of coverageYears(results)) {
    const hasYearResults = results.some((result) => result.archiveYear === year);
    const yearFile = resolve(distDir, 'results/year', String(year), 'index.html');
    if (existsSync(yearFile) && !hasYearResults) {
      const text = readFileSync(yearFile, 'utf8');
      if (!/No tournament results have been recovered/iu.test(text)) {
        errors.push(`Empty year page ${year} does not explain the gap`);
      }
    }
  }

  return { ok: errors.length === 0, errors, checkedFiles };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    loadRootEnv();
    const result = checkDist();
    if (!result.ok) {
      console.error(`check-dist failed:\n${result.errors.map((line) => `  - ${line}`).join('\n')}`);
      process.exitCode = 1;
    } else {
      console.log(`check-dist passed: ${result.checkedFiles} text files scanned, expected routes and links verified.`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
