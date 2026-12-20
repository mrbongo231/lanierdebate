import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@sanity/client';
import { validatePublicResults, type TournamentResult } from '@lanier/shared/results';
import { ROOT, assertHttpsOrigin, isProductionContext, loadRootEnv } from './env';

export interface PrepareOptions {
  root?: string;
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

export interface PrepareSummary {
  mode: 'archive' | 'cms';
  count: number;
  snapshotPath: string;
}

const GROQ_QUERY = `*[_type == "tournamentResult" && approvedForPublicSite == true && _id > $after]
  | order(_id asc)[0...200] {
    "id": _id, "slug": slug.current, title, archiveYear, datePrecision,
    startDate, endDate, eventMonth, postedOn, location, summary, origin, completeness,
    "teamAwards": coalesce(teamAwards[]{label, placement, note}, []),
    "eventGroups": coalesce(eventGroups[]{event, division, note,
      "placements": coalesce(placements[]{outcome, entrantDisplay, note}, [])}, []),
    "sources": coalesce(sources[]{label, url}, [])
  }`;

function formatErrors(errors: ReturnType<typeof validatePublicResults>): string {
  if (errors.ok) return '';
  return errors.errors
    .slice(0, 20)
    .map((issue) => `  [${issue.index}] id=${issue.id ?? 'unknown'} path=${issue.path || '(root)'}: ${issue.message}`)
    .join('\n');
}

export function validateSnapshot(input: unknown, label: string): TournamentResult[] {
  const validated = validatePublicResults(input);
  if (!validated.ok) {
    throw new Error(`${label} failed schema validation:\n${formatErrors(validated)}`);
  }
  return validated.results;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function fetchAllCmsResults(env: NodeJS.ProcessEnv): Promise<unknown[]> {
  const projectId = (env.SANITY_PROJECT_ID ?? '').trim();
  const dataset = (env.SANITY_DATASET ?? '').trim();
  if (!projectId || !dataset) {
    throw new Error('LANIER_CONTENT_MODE=cms requires SANITY_PROJECT_ID and SANITY_DATASET.');
  }
  const token = (env.SANITY_API_READ_TOKEN ?? '').trim();
  const client = createClient({
    projectId,
    dataset,
    apiVersion: '2025-02-19',
    useCdn: false,
    perspective: 'published',
    ...(token ? { token } : {}),
  });

  const results: unknown[] = [];
  let after = '';
  for (let page = 0; page < 500; page += 1) {
    let rows: unknown[] | null = null;
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        rows = await client.fetch<unknown[]>(GROQ_QUERY, { after });
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        if (attempt < 3) await sleep(400 * attempt);
      }
    }
    if (rows === null) {
      throw new Error(
        `Could not load published results from Sanity after 3 attempts (${lastError}). Check SANITY_PROJECT_ID, SANITY_DATASET, network access and the optional read token.`,
      );
    }
    if (!Array.isArray(rows)) throw new Error('Unexpected Sanity response: expected an array of results.');
    results.push(...rows);
    if (rows.length < 200) break;
    const last = rows[rows.length - 1] as { id?: string };
    if (!last?.id) throw new Error('Sanity pagination failed: last record has no id.');
    after = last.id;
  }
  return results;
}

function writeSnapshot(root: string, results: TournamentResult[]): string {
  const generatedDir = resolve(root, '.generated');
  mkdirSync(generatedDir, { recursive: true });
  const snapshotPath = resolve(generatedDir, 'results.json');
  const tempPath = `${snapshotPath}.tmp-${process.pid}`;
  writeFileSync(tempPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  renameSync(tempPath, snapshotPath);
  return snapshotPath;
}

/** Read one-result JSON files that the coach admin saved (published or local test). */
function readPublishedDir(root: string, relative: string): unknown[] {
  const dir = resolve(root, relative);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      try {
        return JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as unknown;
      } catch {
        throw new Error(`Invalid published result file at ${resolve(dir, name)}`);
      }
    });
}

export async function prepareResults(options: PrepareOptions = {}): Promise<PrepareSummary> {
  const root = options.root ?? ROOT;
  const env = options.env ?? process.env;
  if (!options.env) loadRootEnv(resolve(root, '.env'), env);
  const log = options.log ?? (() => {});

  const mode = (env.LANIER_CONTENT_MODE ?? 'archive').trim() || 'archive';
  if (mode !== 'archive' && mode !== 'cms') {
    throw new Error('LANIER_CONTENT_MODE must be "archive" or "cms".');
  }
  if (isProductionContext(env)) {
    assertHttpsOrigin(env.LANIER_SITE_URL, 'LANIER_SITE_URL');
    if ((env.LANIER_STUDIO_URL ?? '').trim()) assertHttpsOrigin(env.LANIER_STUDIO_URL, 'LANIER_STUDIO_URL');
  } else if (env.LANIER_SITE_URL && env.LANIER_SITE_URL.trim()) {
    try {
      new URL(env.LANIER_SITE_URL.trim());
    } catch {
      throw new Error('LANIER_SITE_URL must be a valid URL.');
    }
  }

  let input: unknown;
  let label: string;
  if (mode === 'archive') {
    const archivePath = resolve(root, 'migration/approved/results.ndjson');
    const archived = readFileSync(archivePath, 'utf8').split(/\r?\n/u).filter((line) => line.trim()).map((line, index) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        throw new Error(`Invalid archive record at ${archivePath}:${index + 1}`);
      }
    });
    // Coach-published results live as JSON files in the repository.
    // Local test publishes go to .generated/published (gitignored).
    input = [
      ...archived,
      ...readPublishedDir(root, 'migration/published'),
      ...readPublishedDir(root, '.generated/published'),
    ];
    label = 'Tournament results';
  } else {
    input = await fetchAllCmsResults(env);
    label = 'Published CMS results';
  }

  const results = validateSnapshot(input, label);
  const snapshotPath = writeSnapshot(root, results);
  log(`Prepared ${results.length} validated result(s) in ${mode} mode -> ${snapshotPath}`);
  return { mode, count: results.length, snapshotPath };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  prepareResults({ log: (message) => console.log(message) }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
