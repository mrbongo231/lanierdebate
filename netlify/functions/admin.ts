import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
  buildSlug,
  deriveDraftId,
  isRealCalendarDate,
  resultSchema,
  type TournamentResult,
} from '../../shared/results.ts';

/**
 * Coach admin API for the static site.
 * One admin password protects posting results. A parsed result is validated with
 * the shared schema, saved as a JSON file in the site repository (or in a local
 * folder during development) and starts a rebuild.
 */

export const config = { path: '/api/admin' };

export const COOKIE_NAME = 'lanier_admin';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY_BYTES = 1024 * 1024;

type Env = Record<string, string | undefined>;

interface PublishInput {
  title: string;
  date?: string | null;
  teamAwards?: Array<{ label: string; placement?: string | null }>;
      eventGroups?: Array<{
      event: string;
      division?: string | null;
      note?: string | null;
      placements?: Array<{ outcome: string; entrantDisplay?: string | null; note?: string | null }>;
    }>;
}

const publishInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Enter a tournament title').max(140),
    date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/u, 'Use a valid date')
      .refine(isRealCalendarDate, 'Use a valid date')
      .nullish()
      .transform((value) => value ?? null),
    teamAwards: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(120),
            placement: z
              .string()
              .trim()
              .max(60)
              .nullish()
              .transform((value) => (value && value.length > 0 ? value : null)),
          })
          .strict(),
      )
      .max(50)
      .nullish()
      .transform((value) => value ?? []),
    eventGroups: z
      .array(
        z
          .object({
            event: z.string().trim().min(1).max(120),
            division: z
              .string()
              .trim()
              .max(80)
              .nullish()
              .transform((value) => (value && value.length > 0 ? value : null)),
            note: z
              .string()
              .trim()
              .max(240)
              .nullish()
              .transform((value) => (value && value.length > 0 ? value : null)),
            placements: z
              .array(
                z
                  .object({
                    outcome: z.string().trim().min(1).max(100),
                    entrantDisplay: z
                      .string()
                      .trim()
                      .max(160)
                      .nullish()
                      .transform((value) => (value && value.length > 0 ? value : null)),
                    note: z
                      .string()
                      .trim()
                      .max(240)
                      .nullish()
                      .transform((value) => (value && value.length > 0 ? value : null)),
                  })
                  .strict(),
              )
              .max(200)
              .nullish()
              .transform((value) => value ?? []),
          })
          .strict(),
      )
      .max(200)
      .nullish()
      .transform((value) => value ?? []),
  })
  .strict();

export interface AdminIdentity {
  id: string;
  slug: string;
  result: TournamentResult;
}

export function todayInChicago(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Turn reviewed coach input into a validated public result. */
export function buildPublishedResult(input: unknown, now: Date = new Date()): AdminIdentity {
  const parsed = publishInputSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Check the result fields.';
    throw new AdminError(400, message);
  }
  const data: PublishInput = parsed.data;
  const date = data.date ?? null;
  const datePrecision: 'exact' | 'unknown' = date ? 'exact' : 'unknown';
  const postedOn = todayInChicago(now);
  const archiveYear = date ? Number(date.slice(0, 4)) : Number(postedOn.slice(0, 4));
  const slug = buildSlug(archiveYear, data.title);
  const id = deriveDraftId({ startDate: date, archiveYear, slug });
  const teamAwards = data.teamAwards ?? [];
  const eventGroups = data.eventGroups ?? [];
  const hasPlacements = eventGroups.some((group) => (group.placements ?? []).length > 0);

  const result = resultSchema.parse({
    id,
    slug,
    title: data.title,
    archiveYear,
    datePrecision,
    startDate: date,
    endDate: null,
    eventMonth: null,
    postedOn,
    location: null,
    summary: hasPlacements || teamAwards.length > 0 ? '' : 'Result posted by the coach.',
    teamAwards: teamAwards.map((award) => ({ label: award.label, placement: award.placement ?? null, note: null })),
    eventGroups: eventGroups
      .filter((group) => (group.placements ?? []).length > 0)
      .map((group) => ({
        event: group.event,
        division: group.division ?? null,
        note: group.note ?? null,
        placements: (group.placements ?? []).map((placement) => ({
          outcome: placement.outcome,
          entrantDisplay: placement.entrantDisplay ?? null,
          note: placement.note ?? null,
        })),
      })),
    origin: 'coach',
    completeness: date ? 'complete' : 'partial',
    sources: [],
  });

  return { id, slug, result };
}

export class AdminError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(body: Record<string, unknown>, status: number, headers: HeadersInit = {}): Response {
  const headersOut = new Headers(headers);
  headersOut.set('Content-Type', 'application/json; charset=utf-8');
  headersOut.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: headersOut });
}

function adminPassword(env: Env): string {
  return (env.LANIER_ADMIN_PASSWORD ?? '').trim();
}

function sessionKey(env: Env, password: string): string {
  const explicit = (env.LANIER_SESSION_SECRET ?? '').trim();
  return explicit || createHash('sha256').update(`lanier-admin-session:${password}`).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}

export function createSessionToken(env: Env, nowMs: number = Date.now()): string {
  const password = adminPassword(env);
  const expires = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const signature = createHmac('sha256', sessionKey(env, password)).update(String(expires)).digest('hex');
  return `${expires}.${signature}`;
}

export function verifySessionToken(env: Env, token: string | null | undefined, nowMs: number = Date.now()): boolean {
  const password = adminPassword(env);
  if (!password || !token) return false;
  const [expiresRaw, signature] = token.split('.');
  const expires = Number(expiresRaw);
  if (!Number.isInteger(expires) || !signature) return false;
  if (expires <= Math.floor(nowMs / 1000)) return false;
  const expected = createHmac('sha256', sessionKey(env, password)).update(String(expires)).digest('hex');
  return safeEqual(signature, expected);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

function sessionCookie(request: Request, env: Env, token: string, maxAgeSeconds: number): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

const SLUG_COLLISION_MESSAGE =
  'A different result already uses this title and URL. Change the title or the date so the new page has its own URL.';

interface LocalStore {
  dir: string;
  root: string;
}

function localStore(env: Env): LocalStore | null {
  const dir = (env.LANIER_LOCAL_PUBLISH_DIR ?? '').trim();
  if (!dir) return null;
  const root = (env.LANIER_LOCAL_ROOT ?? '').trim() || resolve(dir, '..', '..');
  return { dir: resolve(dir), root: resolve(root) };
}

interface GitHubConfig {
  token: string;
  repo: string;
  branch: string;
  dir: string;
}

function requireGitHub(env: Env): GitHubConfig {
  const token = (env.GITHUB_TOKEN ?? '').trim();
  const repo = (env.GITHUB_REPO ?? '').trim();
  if (!token || !/^[^/\s]+\/[^/\s]+$/u.test(repo)) {
    throw new AdminError(
      503,
      'Publishing is not configured yet. Set GITHUB_TOKEN and GITHUB_REPO (owner/repository) on the host.',
    );
  }
  const branch = (env.GITHUB_BRANCH ?? '').trim() || 'main';
  const dir = ((env.GITHUB_RESULTS_DIR ?? '').trim() || 'migration/published').replace(/^\/+|\/+$/gu, '');
  return { token, repo, branch, dir };
}

function resultFile(result: TournamentResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

/** Return the id of an existing result file when it holds a different result. */
function conflictingId(text: string, identity: AdminIdentity): string | null {
  try {
    const parsed = JSON.parse(text) as { id?: unknown; slug?: unknown };
    if (parsed && parsed.slug === identity.slug && parsed.id !== identity.id) return String(parsed.id);
    return null;
  } catch {
    return null;
  }
}

function archiveHasOtherResult(root: string, identity: AdminIdentity): boolean {
  const path = resolve(root, 'migration/approved/results.ndjson');
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as { id?: string; slug?: string };
      if (parsed.slug === identity.slug && parsed.id !== identity.id) return true;
    } catch {
      // Ignore a malformed archive line during the collision check.
    }
  }
  return false;
}

function saveLocally(store: LocalStore, identity: AdminIdentity): void {
  if (archiveHasOtherResult(store.root, identity)) throw new AdminError(409, SLUG_COLLISION_MESSAGE);
  for (const dir of [resolve(store.root, 'migration/published'), store.dir]) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
      let text: string;
      try {
        text = readFileSync(join(dir, file), 'utf8');
      } catch {
        continue;
      }
      if (conflictingId(text, identity)) throw new AdminError(409, SLUG_COLLISION_MESSAGE);
    }
  }
  const fileName = `${identity.slug}.json`;
  mkdirSync(store.dir, { recursive: true });
  const target = join(store.dir, fileName);
  const temp = `${target}.tmp-${process.pid}`;
  writeFileSync(temp, resultFile(identity.result), 'utf8');
  renameSync(temp, target);
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

interface AdminResultEntry {
  slug: string;
  title: string;
  year: number | null;
  incomplete: boolean;
  source: 'published' | 'archive';
}

function resultEntry(raw: unknown, source: AdminResultEntry['source']): AdminResultEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.slug !== 'string' || !SLUG_PATTERN.test(data.slug)) return null;
  if (typeof data.title !== 'string' || !data.title.trim()) return null;
  const year = typeof data.archiveYear === 'number' && Number.isInteger(data.archiveYear) ? data.archiveYear : null;
  return {
    slug: data.slug,
    title: data.title,
    year,
    incomplete: data.completeness === 'partial' || data.completeness === 'unknown',
    source,
  };
}

function sortEntries(entries: AdminResultEntry[]): AdminResultEntry[] {
  return entries.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
}

function parseSlugInput(value: unknown): string {
  if (typeof value !== 'string' || value.length > 120 || !SLUG_PATTERN.test(value)) {
    throw new AdminError(400, 'Choose a result to delete.');
  }
  return value;
}

function archiveEntries(root: string): unknown[] {
  const path = resolve(root, 'migration/approved/results.ndjson');
  if (!existsSync(path)) return [];
  const rows: unknown[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as unknown);
    } catch {
      // Ignore a malformed archive line when listing results.
    }
  }
  return rows;
}

function listLocalEntries(store: LocalStore): AdminResultEntry[] {
  const bySlug = new Map<string, AdminResultEntry>();
  for (const dir of [resolve(store.root, 'migration/published'), store.dir]) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
      try {
        const entry = resultEntry(JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown, 'published');
        if (entry) bySlug.set(entry.slug, entry);
      } catch {
        // Ignore an unreadable result file when listing results.
      }
    }
  }
  for (const row of archiveEntries(store.root)) {
    const entry = resultEntry(row, 'archive');
    if (entry && !bySlug.has(entry.slug)) bySlug.set(entry.slug, entry);
  }
  return sortEntries([...bySlug.values()]);
}

function deleteLocally(store: LocalStore, slug: string): boolean {
  let removed = false;
  for (const dir of [store.dir, resolve(store.root, 'migration/published')]) {
    const target = join(dir, `${slug}.json`);
    if (existsSync(target)) {
      unlinkSync(target);
      removed = true;
    }
  }
  const archivePath = resolve(store.root, 'migration/approved/results.ndjson');
  if (existsSync(archivePath)) {
    const lines = readFileSync(archivePath, 'utf8').split(/\r?\n/u);
    const kept: string[] = [];
    let changed = false;
    for (const line of lines) {
      if (!line.trim()) {
        kept.push(line);
        continue;
      }
      try {
        const parsed = JSON.parse(line) as { slug?: unknown };
        if (parsed.slug === slug) {
          changed = true;
          continue;
        }
      } catch {
        // Keep a malformed archive line so other data is not lost.
      }
      kept.push(line);
    }
    if (changed) {
      const temp = `${archivePath}.tmp-${process.pid}`;
      writeFileSync(temp, kept.join('\n'), 'utf8');
      renameSync(temp, archivePath);
      removed = true;
    }
  }
  return removed;
}

const GITHUB_API = 'https://api.github.com';

function githubHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'lanier-speech-debate-site',
    ...extra,
  };
}

function decodeGithubContent(payload: { content?: unknown; encoding?: unknown }): string {
  if (typeof payload.content !== 'string') return '';
  if (payload.encoding === 'base64' || payload.encoding === undefined) {
    return Buffer.from(payload.content.replace(/\s+/gu, ''), 'base64').toString('utf8');
  }
  return payload.content;
}

async function saveToGitHub(config: GitHubConfig, identity: AdminIdentity): Promise<void> {
  const headers = githubHeaders(config.token);
  const contentsBase = `${GITHUB_API}/repos/${config.repo}/contents`;

  const archiveUrl = `${contentsBase}/migration/approved/results.ndjson?ref=${encodeURIComponent(config.branch)}`;
  const archiveResponse = await fetch(archiveUrl, { headers });
  if (archiveResponse.ok) {
    const archiveText = decodeGithubContent((await archiveResponse.json()) as { content?: unknown; encoding?: unknown });
    for (const line of archiveText.split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as { id?: string; slug?: string };
        if (parsed.slug === identity.slug && parsed.id !== identity.id) throw new AdminError(409, SLUG_COLLISION_MESSAGE);
      } catch (error) {
        if (error instanceof AdminError) throw error;
      }
    }
  } else if (archiveResponse.status !== 404) {
    const detail = await archiveResponse.text().catch(() => '');
    throw new AdminError(502, `Could not check existing results in GitHub (${archiveResponse.status}). ${detail.slice(0, 200)}`.trim());
  }

  const fileUrl = `${contentsBase}/${config.dir}/${identity.slug}.json?ref=${encodeURIComponent(config.branch)}`;
  let sha: string | undefined;
  const existing = await fetch(fileUrl, { headers });
  if (existing.ok) {
    const payload = (await existing.json()) as { content?: unknown; encoding?: unknown; sha?: unknown };
    if (typeof payload.sha === 'string') sha = payload.sha;
    const existingText = decodeGithubContent(payload);
    if (conflictingId(existingText, identity)) throw new AdminError(409, SLUG_COLLISION_MESSAGE);
  } else if (existing.status !== 404) {
    const detail = await existing.text().catch(() => '');
    throw new AdminError(502, `Could not check existing results in GitHub (${existing.status}). ${detail.slice(0, 200)}`.trim());
  }

  const saveUrl = `${contentsBase}/${config.dir}/${identity.slug}.json`;
  const body: Record<string, unknown> = {
    message: `Add tournament result: ${identity.result.title}`,
    content: Buffer.from(resultFile(identity.result), 'utf8').toString('base64'),
    branch: config.branch,
  };
  if (sha) body.sha = sha;
  const response = await fetch(saveUrl, {
    method: 'PUT',
    headers: githubHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new AdminError(502, `GitHub did not save the result (${response.status}). ${detail.slice(0, 200)}`.trim());
  }
}

async function listGitHubEntries(config: GitHubConfig): Promise<AdminResultEntry[]> {
  const headers = githubHeaders(config.token);
  const contentsBase = `${GITHUB_API}/repos/${config.repo}/contents`;
  const ref = encodeURIComponent(config.branch);
  const bySlug = new Map<string, AdminResultEntry>();

  const dirUrl = `${contentsBase}/${config.dir}?ref=${ref}`;
  const dirResponse = await fetch(dirUrl, { headers });
  if (dirResponse.ok) {
    const listing = (await dirResponse.json()) as unknown;
    if (Array.isArray(listing)) {
      for (const item of listing) {
        if (!item || typeof item !== 'object') continue;
        const file = item as { name?: unknown; type?: unknown };
        if (typeof file.name !== 'string' || !file.name.endsWith('.json')) continue;
        if (file.type === 'dir') continue;
        const fileResponse = await fetch(`${contentsBase}/${config.dir}/${file.name}?ref=${ref}`, { headers });
        if (!fileResponse.ok) continue;
        const payload = (await fileResponse.json()) as { content?: unknown; encoding?: unknown };
        try {
          const entry = resultEntry(JSON.parse(decodeGithubContent(payload)) as unknown, 'published');
          if (entry) bySlug.set(entry.slug, entry);
        } catch {
          // Ignore an unreadable result file when listing results.
        }
      }
    }
  } else if (dirResponse.status !== 404) {
    const detail = await dirResponse.text().catch(() => '');
    throw new AdminError(502, `Could not load results from GitHub (${dirResponse.status}). ${detail.slice(0, 200)}`.trim());
  }

  const archiveUrl = `${contentsBase}/migration/approved/results.ndjson?ref=${ref}`;
  const archiveResponse = await fetch(archiveUrl, { headers });
  if (archiveResponse.ok) {
    const payload = (await archiveResponse.json()) as { content?: unknown; encoding?: unknown };
    const text = decodeGithubContent(payload);
    for (const line of text.split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try {
        const entry = resultEntry(JSON.parse(line) as unknown, 'archive');
        if (entry && !bySlug.has(entry.slug)) bySlug.set(entry.slug, entry);
      } catch {
        // Ignore a malformed archive line when listing results.
      }
    }
  } else if (archiveResponse.status !== 404) {
    const detail = await archiveResponse.text().catch(() => '');
    throw new AdminError(502, `Could not load results from GitHub (${archiveResponse.status}). ${detail.slice(0, 200)}`.trim());
  }

  return sortEntries([...bySlug.values()]);
}

async function deleteFromGitHub(config: GitHubConfig, slug: string): Promise<boolean> {
  const headers = githubHeaders(config.token);
  const contentsBase = `${GITHUB_API}/repos/${config.repo}/contents`;
  const ref = encodeURIComponent(config.branch);
  const jsonHeaders = githubHeaders(config.token, { 'Content-Type': 'application/json' });
  let removed = false;

  const filePath = `${config.dir}/${slug}.json`;
  const fileResponse = await fetch(`${contentsBase}/${filePath}?ref=${ref}`, { headers });
  if (fileResponse.ok) {
    const payload = (await fileResponse.json()) as { sha?: unknown };
    if (typeof payload.sha === 'string') {
      const deleteResponse = await fetch(`${contentsBase}/${filePath}`, {
        method: 'DELETE',
        headers: jsonHeaders,
        body: JSON.stringify({
          message: `Delete tournament result: ${slug}`,
          sha: payload.sha,
          branch: config.branch,
        }),
      });
      if (!deleteResponse.ok) {
        const detail = await deleteResponse.text().catch(() => '');
        throw new AdminError(502, `GitHub did not delete the result (${deleteResponse.status}). ${detail.slice(0, 200)}`.trim());
      }
      removed = true;
    }
  } else if (fileResponse.status !== 404) {
    const detail = await fileResponse.text().catch(() => '');
    throw new AdminError(502, `Could not check the result in GitHub (${fileResponse.status}). ${detail.slice(0, 200)}`.trim());
  }

  const archivePath = 'migration/approved/results.ndjson';
  const archiveUrl = `${contentsBase}/${archivePath}?ref=${ref}`;
  const archiveResponse = await fetch(archiveUrl, { headers });
  if (archiveResponse.ok) {
    const payload = (await archiveResponse.json()) as { sha?: unknown; content?: unknown; encoding?: unknown };
    const text = decodeGithubContent(payload);
    const kept: string[] = [];
    let changed = false;
    for (const line of text.split(/\r?\n/u)) {
      if (!line.trim()) {
        kept.push(line);
        continue;
      }
      try {
        const parsed = JSON.parse(line) as { slug?: unknown };
        if (parsed.slug === slug) {
          changed = true;
          continue;
        }
      } catch {
        // Keep a malformed archive line so other data is not lost.
      }
      kept.push(line);
    }
    if (changed && typeof payload.sha === 'string') {
      const updateResponse = await fetch(`${contentsBase}/${archivePath}`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({
          message: `Remove tournament result from archive: ${slug}`,
          content: Buffer.from(kept.join('\n'), 'utf8').toString('base64'),
          sha: payload.sha,
          branch: config.branch,
        }),
      });
      if (!updateResponse.ok) {
        const detail = await updateResponse.text().catch(() => '');
        throw new AdminError(502, `GitHub did not remove the archive result (${updateResponse.status}). ${detail.slice(0, 200)}`.trim());
      }
      removed = true;
    }
  } else if (archiveResponse.status !== 404) {
    const detail = await archiveResponse.text().catch(() => '');
    throw new AdminError(502, `Could not check the archive in GitHub (${archiveResponse.status}). ${detail.slice(0, 200)}`.trim());
  }

  return removed;
}

async function publishResult(env: Env, identity: AdminIdentity): Promise<'github' | 'local'> {
  const store = localStore(env);
  if (store) {
    saveLocally(store, identity);
    return 'local';
  }
  await saveToGitHub(requireGitHub(env), identity);
  return 'github';
}

async function startBuild(env: Env): Promise<{ triggered: boolean; configured: boolean }> {
  const hook = (env.LANIER_BUILD_HOOK_URL ?? '').trim();
  if (!/^https:\/\//iu.test(hook)) return { triggered: false, configured: false };
  try {
    const response = await fetch(hook, { method: 'POST' });
    return { triggered: response.ok, configured: true };
  } catch {
    return { triggered: false, configured: true };
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_BODY_BYTES) throw new AdminError(413, 'The request is too large.');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new AdminError(413, 'The request is too large.');
  try {
    const parsed: unknown = JSON.parse(text || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new AdminError(400, 'Send a JSON request body.');
  }
}

async function handleAdminRequestInner(request: Request, env: Env): Promise<Response> {
  const password = adminPassword(env);
  if (!password) {
    return jsonResponse({ ok: false, error: 'Coach sign-in is not configured yet. Set LANIER_ADMIN_PASSWORD on the host.' }, 503);
  }

  const url = new URL(request.url);
  const action = url.searchParams.get('action') ?? (request.method === 'GET' ? 'session' : '');
  const authenticated = verifySessionToken(env, readCookie(request, COOKIE_NAME));

  if (request.method === 'GET') {
    if (action === 'session') return jsonResponse({ ok: true, authenticated, configured: true }, 200);
    if (action === 'results') {
      if (!authenticated) return jsonResponse({ ok: false, error: 'Sign in first.' }, 401);
      const store = localStore(env);
      const entries = store ? listLocalEntries(store) : await listGitHubEntries(requireGitHub(env));
      return jsonResponse({ ok: true, results: entries }, 200);
    }
    return jsonResponse({ ok: false, error: 'Not found.' }, 404);
  }
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
  if (!sameOrigin(request)) return jsonResponse({ ok: false, error: 'Request origin is not allowed.' }, 403);

  if (action === 'login') {
    const body = await readJsonBody(request);
    const candidate = typeof body.password === 'string' ? body.password : '';
    if (!candidate || !safeEqual(candidate, password)) {
      return jsonResponse({ ok: false, error: 'That password is not correct.' }, 401);
    }
    const token = createSessionToken(env);
    return jsonResponse({ ok: true, authenticated: true }, 200, {
      'Set-Cookie': sessionCookie(request, env, token, SESSION_TTL_SECONDS),
    });
  }

  if (action === 'logout') {
    return jsonResponse({ ok: true, authenticated: false }, 200, {
      'Set-Cookie': sessionCookie(request, env, '', 0),
    });
  }

  if (action === 'publish') {
    if (!authenticated) return jsonResponse({ ok: false, error: 'Sign in first.' }, 401);
    const body = await readJsonBody(request);
    const identity = buildPublishedResult(body);
    const store = await publishResult(env, identity);
    const build = store === 'local' ? { triggered: false, configured: false } : await startBuild(env);
    return jsonResponse(
      {
        ok: true,
        slug: identity.slug,
        path: `/results/${identity.slug}/`,
        id: identity.id,
        buildTriggered: build.triggered,
        buildConfigured: build.configured,
        message:
          store === 'local'
            ? 'Published. The new result page will be ready in a moment.'
            : build.triggered
              ? 'Published. The new page will be live after the site rebuild finishes in a minute or two.'
              : 'Published. The new page will be live after the next site build.',
      },
      200,
    );
  }

  if (action === 'delete') {
    if (!authenticated) return jsonResponse({ ok: false, error: 'Sign in first.' }, 401);
    const body = await readJsonBody(request);
    const slug = parseSlugInput(body.slug);
    const store = localStore(env);
    const removed = store
      ? deleteLocally(store, slug)
      : await deleteFromGitHub(requireGitHub(env), slug);
    if (!removed) throw new AdminError(404, 'That result was not found. It may already be deleted.');
    const build = store ? { triggered: false, configured: false } : await startBuild(env);
    return jsonResponse(
      {
        ok: true,
        slug,
        buildTriggered: build.triggered,
        buildConfigured: build.configured,
        message: store
          ? 'Deleted. The result page will be gone in a moment.'
          : build.triggered
            ? 'Deleted. The result page will be gone after the site rebuild finishes in a minute or two.'
            : 'Deleted. The result page will be gone after the next site build.',
      },
      200,
    );
  }

  return jsonResponse({ ok: false, error: 'Unknown action.' }, 400);
}

/** Netlify Functions v2 exposes site variables on Netlify.env, not always on process.env. */
function runtimeEnv(): Env {
  const netlifyEnv = (globalThis as { Netlify?: { env?: { get?: (key: string) => string | undefined } } }).Netlify?.env;
  if (!netlifyEnv?.get) return process.env;
  return new Proxy(process.env as Env, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined;
      const value = netlifyEnv.get!(prop);
      return value !== undefined ? value : target[prop];
    },
  });
}

export async function handleAdminRequest(request: Request, env: Env = runtimeEnv()): Promise<Response> {
  try {
    return await handleAdminRequestInner(request, env);
  } catch (error) {
    if (error instanceof AdminError) return jsonResponse({ ok: false, error: error.message }, error.status);
    return jsonResponse({ ok: false, error: 'The admin request failed. Try again.' }, 500);
  }
}

/** Netlify passes (request, context) to the default export, so ignore its second argument. */
export default function netlifyHandler(request: Request): Promise<Response> {
  return handleAdminRequest(request, runtimeEnv());
}
