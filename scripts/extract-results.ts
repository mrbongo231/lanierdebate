import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { ROOT, loadRootEnv } from './env';

export interface RawPost {
  sourceId: string;
  id: string | null;
  title: string;
  href: string | null;
  postedText: string;
  lines: string[];
  attachmentHrefs: string[];
}

export interface ExtractionIssue {
  id?: string;
  sourceId: string;
  postId?: string | null;
  type: string;
  detail?: string;
}

export interface ResultSuggestion {
  event: string | null;
  division: string | null;
  outcome: string | null;
  kind: 'placement' | 'record' | 'unparsed';
  /** Private recovery evidence; never copied to public fixtures. */
  sourceLine: string;
}

export interface RecoveryCandidate extends RawPost {
  classified: 'result' | 'mixed' | 'notice' | 'resource' | 'unknown';
  canonicalKey: string;
  sourceIds: string[];
  suggestions: ResultSuggestion[];
  issueTypes: string[];
}

/** Starter parser from ARCHIVE_RECOVERY.md, adapted for saved HTML files. */
export function readWeeblyPosts(html: string, sourceId: string): { posts: RawPost[]; issues: ExtractionIssue[] } {
  const $ = load(html);
  const posts: RawPost[] = [];
  const issues: ExtractionIssue[] = [];

  function clean(value: string): string {
    return value.normalize('NFC').replace(/[\u200B\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim();
  }

  for (const element of $('.blog-post').toArray()) {
    const post = $(element);
    const titleElement = post.find('.blog-title').first();
    const id = post.attr('id')?.match(/^blog-post-(\d+)$/u)?.[1] ?? null;
    const title = clean(titleElement.text());
    const href = titleElement.find('a[href]').first().attr('href') ?? null;
    const postedText = clean(post.find('.date-text').first().text());
    const body = post.find('.blog-content').first();
    const attachmentHrefs = body
      .find('a[href], img[src]')
      .toArray()
      .map((node) => $(node).attr('href') ?? $(node).attr('src'))
      .filter((value): value is string => Boolean(value));

    const text = body.clone();
    text.find('script, style, iframe, noscript, button').remove();
    text.find('br').replaceWith('\n');
    text.find('h2, h3, h4, div, p, li, tr').append('\n');
    text.find('td, th').append(' | ');
    const lines = text
      .text()
      .split(/\r?\n/u)
      .map(clean)
      .filter(Boolean);

    if (!title || !body.length || !lines.length || lines.some((line) => line.includes('\uFFFD'))) {
      issues.push({ sourceId, postId: id, type: 'needs-manual-reading' });
    }
    posts.push({ sourceId, id, title, href, postedText, lines, attachmentHrefs });
  }

  if (!posts.length) {
    issues.push({ sourceId, type: 'no-blog-posts-found' });
  }
  return { posts, issues };
}

/** Unwrap Wayback prefixes, decode percent-encoding, drop fragments/trailing slashes. */
export function canonicalizeLegacyUrl(href: string | null): string | null {
  if (!href) return null;
  let value = href.trim();
  const wayback = /^https?:\/\/web\.archive\.org\/web\/[^/]+\/(.+)$/u.exec(value);
  if (wayback) value = wayback[1]!;
  if (value.startsWith('//')) value = `http:${value}`;
  try {
    if (/^https?:\/\//iu.test(value)) {
      const url = new URL(value);
      if (!/(^|\.)lanierspeechanddebate\.org$/iu.test(url.hostname)) return null;
      let pathname = url.pathname;
      try {
        pathname = decodeURIComponent(pathname);
      } catch {
        // keep raw path
      }
      pathname = pathname.replace(/\/+$/u, '');
      return pathname || '/';
    }
    if (value.startsWith('/')) {
      const [pathPart] = value.split('#');
      let pathname = pathPart!.split('?')[0]!;
      try {
        pathname = decodeURIComponent(pathname);
      } catch {
        // keep raw path
      }
      pathname = pathname.replace(/\/+$/u, '');
      return pathname || '/';
    }
  } catch {
    return null;
  }
  return null;
}

const RESULT_CUES = /\b(place[ds]?|finished|won|wins?|champions?|finalists?|semifinalists?|quarterfinalists?|octafinalists?|sweepstakes|results|awarded|medal)\b/iu;
const NOTICE_CUES = /\b(join|meeting|practice|schedule|reminder|sign[- ]?up|tryouts?|interest meeting|parent meeting)\b/iu;
const RESOURCE_CUES = /\b(form|forms|resources?|download|handbook|paperwork|link)\b/iu;

export function classifyPost(post: RawPost): RecoveryCandidate['classified'] {
  const body = `${post.title} ${post.lines.join(' ')}`.toLowerCase();
  const hasResult = RESULT_CUES.test(body);
  const hasNotice = NOTICE_CUES.test(body);
  const hasResource = RESOURCE_CUES.test(body) || /\.(pdf|docx?)(\?|$)/iu.test(post.attachmentHrefs.join(' '));
  if (hasResult && (hasNotice || hasResource)) return 'mixed';
  if (hasResult) return 'result';
  if (hasResource) return 'resource';
  if (hasNotice) return 'notice';
  return 'unknown';
}

const OUTCOME_SUFFIX = /^(?:\d{1,2}(?:st|nd|rd|th)(?:\s+place)?|champions?|co-champions?|runner-ups?|finalists?|semifinalists?|quarterfinalists?|octafinalists?|double octafinalists?|alternates?|honorable mentions?)$/iu;
const RECORD_SUFFIX = /^\d+-\d+$/u;

/** Suggestion-only extraction. Names stay in the private source lines; nothing is published. */
export function extractResultSuggestions(post: RawPost): ResultSuggestion[] {
  const suggestions: ResultSuggestion[] = [];
  let currentEvent: string | null = null;
  let currentDivision: string | null = null;
  for (const line of post.lines) {
    const separators: number[] = [];
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '-' || ch === '–' || ch === '—') separators.push(i);
    }
    let matched = false;
    for (let p = separators.length - 1; p >= 0; p -= 1) {
      const index = separators[p]!;
      const left = line.slice(0, index).trim();
      const right = line.slice(index + 1).trim();
      if (!left || !right) continue;
      if (RECORD_SUFFIX.test(right)) {
        suggestions.push({ event: currentEvent, division: currentDivision, outcome: null, kind: 'record', sourceLine: line });
        matched = true;
        break;
      }
      if (OUTCOME_SUFFIX.test(right)) {
        suggestions.push({
          event: currentEvent,
          division: currentDivision,
          outcome: right.replace(/^(\d{1,2})(ST|ND|RD|TH)/iu, (_m, d: string, s: string) => `${d}${s.toLowerCase()}`),
          kind: 'placement',
          sourceLine: line,
        });
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const looksLikeHeading =
      line.length > 2 &&
      line.length <= 80 &&
      !/[.!?]$/u.test(line) &&
      !RESULT_CUES.test(line) &&
      !NOTICE_CUES.test(line) &&
      !line.includes(' - ') &&
      !/^https?:\/\//iu.test(line);
    if (looksLikeHeading) {
      const divisionMatch = /^(.*?)\s*[-–—:(]\s*(Novice|Junior Varsity|JV|Varsity|Championship|Open|Middle School)\)?\s*$/iu.exec(line);
      if (divisionMatch) {
        currentEvent = divisionMatch[1]!.replace(/[:(\s]+$/u, '').trim();
        currentDivision = divisionMatch[2]!;
      } else {
        currentEvent = line.replace(/[:]+$/u, '').trim();
        currentDivision = null;
      }
    }
  }
  return suggestions;
}

function normalizedContent(post: RawPost): string {
  return [post.title, ...post.lines].join(' ').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Deduplicate replicas by numeric ID, verified permalink or identical normalized content. */
export function dedupePosts(posts: RawPost[]): { merged: RecoveryCandidate[]; mergedCount: number } {
  const candidates: RecoveryCandidate[] = [];
  let mergedCount = 0;

  for (const post of posts) {
    const canonicalKey = canonicalizeLegacyUrl(post.href) ?? (post.id ? `id:${post.id}` : `title:${normalizedContent(post)}`);
    const contentKey = normalizedContent(post);
    const existing = candidates.find((candidate) => {
      if (post.id && candidate.id && post.id === candidate.id && candidate.title === post.title) return true;
      if (candidate.canonicalKey && post.href && candidate.canonicalKey === canonicalKey && canonicalKey !== '/') return true;
      return normalizedContent(candidate) === contentKey && contentKey.length > 0;
    });
    if (existing) {
      mergedCount += 1;
      if (!existing.sourceIds.includes(post.sourceId)) existing.sourceIds.push(post.sourceId);
      for (const href of post.attachmentHrefs) {
        if (!existing.attachmentHrefs.includes(href)) existing.attachmentHrefs.push(href);
      }
      continue;
    }
    const suggestions = extractResultSuggestions(post);
    const issueTypes = new Set<string>();
    if (post.lines.some((line) => /Ã|Â|â€|ðŸ/u.test(line))) issueTypes.add('mojibake');
    if (post.lines.some((line) => line.includes('\uFFFD'))) issueTypes.add('replacement-character');
    if (!post.lines.length) issueTypes.add('image-only-post');
    if (suggestions.some((suggestion) => suggestion.kind === 'record')) issueTypes.add('round-record');
    if (suggestions.some((suggestion) => suggestion.kind === 'unparsed')) issueTypes.add('unparsed-result-line');
    candidates.push({
      ...post,
      classified: classifyPost(post),
      canonicalKey,
      sourceIds: [post.sourceId],
      suggestions,
      issueTypes: [...issueTypes],
    });
  }
  return { merged: candidates, mergedCount };
}

export function extractFromHtmlFiles(inputDir: string): {
  candidates: RecoveryCandidate[];
  issues: ExtractionIssue[];
  mergedCount: number;
  postCount: number;
} {
  const files: string[] = [];
  const visit = (target: string) => {
    const info = statSync(target);
    if (info.isDirectory()) for (const name of readdirSync(target)) visit(join(target, name));
    else if (['.html', '.htm'].includes(extname(target).toLowerCase())) files.push(target);
  };
  visit(inputDir);
  files.sort();

  const allPosts: RawPost[] = [];
  const issues: ExtractionIssue[] = [];
  files.forEach((file, index) => {
    const sourceId = `LOCAL-${String(index + 1).padStart(4, '0')}`;
    const html = readFileSync(file, 'utf8');
    const { posts, issues: fileIssues } = readWeeblyPosts(html, sourceId);
    allPosts.push(...posts);
    issues.push(...fileIssues.map((issue) => ({ ...issue, detail: file })));
  });

  const { merged, mergedCount } = dedupePosts(allPosts);
  for (const candidate of merged) {
    for (const type of candidate.issueTypes) {
      issues.push({ sourceId: candidate.sourceIds[0]!, postId: candidate.id, type });
    }
  }
  return { candidates: merged, issues, mergedCount, postCount: allPosts.length };
}

export function runExtraction(inputDir: string, outputPath: string = resolve(ROOT, '.recovery-work/candidates.json')): {
  postCount: number;
  candidateCount: number;
  mergedCount: number;
  issues: ExtractionIssue[];
  outputPath: string;
} {
  const result = extractFromHtmlFiles(inputDir);
  mkdirSync(resolve(outputPath, '..'), { recursive: true });
  const withIds = result.issues.map((issue, index) => ({ ...issue, id: `EXT-${String(index + 1).padStart(4, '0')}` }));
  writeFileSync(
    outputPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        privateReviewOnly: true,
        candidates: result.candidates.map((candidate) => ({ ...candidate, classified: candidate.classified })),
        issues: withIds,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  return {
    postCount: result.postCount,
    candidateCount: result.candidates.length,
    mergedCount: result.mergedCount,
    issues: withIds,
    outputPath,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    loadRootEnv();
    const args = process.argv.slice(2);
    const inputIndex = args.indexOf('--input');
    const input = inputIndex >= 0 ? args[inputIndex + 1] : undefined;
    if (!input) {
      console.error('Usage: npm run recover:extract -- --input <saved-html-dir>');
      process.exitCode = 1;
    } else {
      const summary = runExtraction(resolve(process.cwd(), input));
      console.log(`Posts read: ${summary.postCount}`);
      console.log(`Unique candidates: ${summary.candidateCount} (merged duplicates: ${summary.mergedCount})`);
      console.log(`Issues: ${summary.issues.length}`);
      for (const issue of summary.issues) console.log(`  ${issue.id}: ${issue.type} (post ${issue.postId ?? 'n/a'})`);
      console.log(`Draft candidates written to ${summary.outputPath} (ignored recovery directory).`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
