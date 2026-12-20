import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@sanity/client';
import { resultSchema, stripDraftsPrefix, type TournamentResult } from '@lanier/shared/results';
import { ROOT, loadRootEnv } from './env';

export interface ImportRecord {
  result: TournamentResult;
  draftId: string;
  publishedId: string;
}

export interface ExistingIndex {
  draftIds: Set<string>;
  publishedIds: Set<string>;
  slugsByPublishedId: Map<string, string>;
}

export interface ImportPlan {
  creates: ImportRecord[];
  skips: { id: string; reason: string }[];
  conflicts: { id: string; reason: string }[];
}

function stableKey(prefix: string, ...parts: Array<string | number>): string {
  return [prefix, ...parts].join('-').replace(/[^A-Za-z0-9_-]+/gu, '-');
}

/** Validate approved NDJSON lines and derive persistent IDs. */
export function parseApprovedNdjson(text: string): { records: ImportRecord[]; errors: string[] } {
  const errors: string[] = [];
  const records: ImportRecord[] = [];
  const lines = text.split(/\r?\n/u).filter((line) => line.trim().length > 0);
  const seenIds = new Set<string>();
  const seenSlugs = new Map<string, string>();
  lines.forEach((line, index) => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      errors.push(`line ${index + 1}: invalid JSON`);
      return;
    }
    const parsed = resultSchema.safeParse(raw);
    if (!parsed.success) {
      const id = raw && typeof raw === 'object' ? (raw as { id?: string }).id : undefined;
      for (const issue of parsed.error.issues) {
        errors.push(`line ${index + 1} id=${id ?? 'unknown'} path=${issue.path.join('.')}: ${issue.message}`);
      }
      return;
    }
    const result = parsed.data;
    if (seenIds.has(result.id)) {
      errors.push(`line ${index + 1}: duplicate id "${result.id}" in batch`);
      return;
    }
    const slugOwner = seenSlugs.get(result.slug);
    if (slugOwner && slugOwner !== result.id) {
      errors.push(`line ${index + 1}: duplicate slug "${result.slug}" in batch`);
      return;
    }
    seenIds.add(result.id);
    seenSlugs.set(result.slug, result.id);
    records.push({ result, publishedId: result.id, draftId: `drafts.${result.id}` });
  });
  return { records, errors };
}

/** Convert an approved public record into a Sanity draft payload (approval unchecked). */
export function toSanityDraft(record: ImportRecord): Record<string, unknown> {
  const result = record.result;
  return {
    _id: record.draftId,
    _type: 'tournamentResult',
    title: result.title,
    slug: { _type: 'slug', current: result.slug },
    archiveYear: result.archiveYear,
    datePrecision: result.datePrecision,
    startDate: result.startDate,
    endDate: result.endDate,
    eventMonth: result.eventMonth,
    postedOn: result.postedOn,
    location: result.location,
    summary: result.summary,
    teamAwards: result.teamAwards.map((award, index) => ({
      _type: 'teamAward',
      _key: stableKey('award', index),
      label: award.label,
      placement: award.placement,
      note: award.note,
    })),
    eventGroups: result.eventGroups.map((group, groupIndex) => ({
      _type: 'eventGroup',
      _key: stableKey('group', groupIndex),
      event: group.event,
      division: group.division,
      note: group.note,
      placements: group.placements.map((placement, placementIndex) => ({
        _type: 'placement',
        _key: stableKey('placement', groupIndex, placementIndex),
        outcome: placement.outcome,
        entrantDisplay: placement.entrantDisplay,
        note: placement.note,
      })),
    })),
    origin: result.origin,
    completeness: result.completeness,
    approvedForPublicSite: false,
    sources: result.sources.map((source, index) => ({
      _type: 'source',
      _key: stableKey('source', index),
      label: source.label,
      url: source.url,
    })),
  };
}

export function planImport(records: ImportRecord[], existing: ExistingIndex): ImportPlan {
  const plan: ImportPlan = { creates: [], skips: [], conflicts: [] };
  const plannedSlugs = new Map<string, string>();
  for (const record of records) {
    const id = record.publishedId;
    const present = existing.draftIds.has(record.draftId) || existing.publishedIds.has(id);
    if (present) {
      plan.skips.push({ id, reason: 'already exists (draft or published)' });
      continue;
    }
    const existingSlugOwner = [...existing.slugsByPublishedId.entries()].find(([, slug]) => slug === record.result.slug);
    const plannedSlugOwner = plannedSlugs.get(record.result.slug);
    if (existingSlugOwner && existingSlugOwner[0] !== id) {
      plan.conflicts.push({ id, reason: `slug "${record.result.slug}" is already used by ${existingSlugOwner[0]}` });
      continue;
    }
    if (plannedSlugOwner && plannedSlugOwner !== id) {
      plan.conflicts.push({ id, reason: `slug "${record.result.slug}" is already planned by ${plannedSlugOwner}` });
      continue;
    }
    plannedSlugs.set(record.result.slug, id);
    plan.creates.push(record);
  }
  return plan;
}

export function buildExistingIndex(documents: Array<{ _id: string; slug?: string | null }>): ExistingIndex {
  const index: ExistingIndex = { draftIds: new Set(), publishedIds: new Set(), slugsByPublishedId: new Map() };
  for (const doc of documents) {
    const id = String(doc._id ?? '');
    if (id.startsWith('drafts.')) index.draftIds.add(id);
    else {
      index.publishedIds.add(id);
      if (doc.slug) index.slugsByPublishedId.set(id, doc.slug);
    }
    if (id.startsWith('drafts.') && doc.slug) {
      const base = stripDraftsPrefix(id);
      if (!index.slugsByPublishedId.has(base)) index.slugsByPublishedId.set(base, doc.slug);
    }
  }
  return index;
}

export function loadManifestIndex(manifestPath: string = resolve(ROOT, 'migration/inventory/existing-ids.json')): ExistingIndex {
  if (!existsSync(manifestPath)) return { draftIds: new Set(), publishedIds: new Set(), slugsByPublishedId: new Map() };
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      documents?: Array<{ _id: string; slug?: string | null }>;
    };
    return buildExistingIndex(parsed.documents ?? []);
  } catch {
    return { draftIds: new Set(), publishedIds: new Set(), slugsByPublishedId: new Map() };
  }
}

export async function fetchExistingIndexFromSanity(
  client: ReturnType<typeof createClient>,
  records: ImportRecord[],
): Promise<ExistingIndex> {
  const ids = records.flatMap((record) => [record.draftId, record.publishedId]);
  const slugs = records.map((record) => record.result.slug);
  const rows = await client.fetch<Array<{ _id: string; slug: string | null }>>(
    `*[_type == "tournamentResult" && (_id in $ids || slug.current in $slugs)]{_id, "slug": slug.current}`,
    { ids, slugs },
  );
  return buildExistingIndex(rows);
}

function readArg(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main() {
  loadRootEnv();
  const args = process.argv.slice(2);
  const inputArg = readArg(args, '--input');
  const inputPath = resolve(process.cwd(), inputArg ?? 'migration/approved/results.ndjson');
  const apply = args.includes('--apply');
  const manifestPath = readArg(args, '--manifest');
  if (!existsSync(inputPath)) {
    throw new Error(`Approved NDJSON not found: ${inputPath}`);
  }
  const { records, errors } = parseApprovedNdjson(readFileSync(inputPath, 'utf8'));
  if (errors.length > 0) {
    throw new Error(`Approved file failed validation:\n${errors.map((line) => `  ${line}`).join('\n')}`);
  }
  console.log(`Validated ${records.length} approved record(s) from ${inputPath}`);

  if (!apply) {
    const existing = loadManifestIndex(manifestPath ? resolve(process.cwd(), manifestPath) : undefined);
    const plan = planImport(records, existing);
    console.log('Dry run (no writes). Add --apply with confirmed destination settings to create drafts.');
    console.log(`  would create: ${plan.creates.length}`);
    console.log(`  would skip: ${plan.skips.length}`);
    console.log(`  conflicts: ${plan.conflicts.length}`);
    for (const skip of plan.skips) console.log(`  skip ${skip.id}: ${skip.reason}`);
    for (const conflict of plan.conflicts) console.log(`  conflict ${conflict.id}: ${conflict.reason}`);
    for (const create of plan.creates) console.log(`  create ${create.draftId} (slug ${create.result.slug})`);
    return;
  }

  const projectId = (readArg(args, '--project-id') ?? process.env.SANITY_PROJECT_ID ?? '').trim();
  const dataset = (readArg(args, '--dataset') ?? process.env.SANITY_DATASET ?? '').trim();
  const token = (process.env.SANITY_IMPORT_TOKEN ?? '').trim();
  if (!projectId || !dataset || !token) {
    throw new Error(
      '--apply requires an explicit target (--project-id/--dataset or SANITY_PROJECT_ID/SANITY_DATASET) and SANITY_IMPORT_TOKEN. Pause coach editing during the initial import.',
    );
  }
  if (dataset === 'production' && !args.includes('--confirm-production')) {
    throw new Error('Refusing to write to the production dataset without --confirm-production after the school approves the batch.');
  }
  const client = createClient({ projectId, dataset, apiVersion: '2025-02-19', useCdn: false, token });
  const existing = await fetchExistingIndexFromSanity(client, records);
  const plan = planImport(records, existing);
  console.log(`Create: ${plan.creates.length}, skip: ${plan.skips.length}, conflicts: ${plan.conflicts.length}`);
  if (plan.conflicts.length > 0) {
    for (const conflict of plan.conflicts) console.error(`  conflict ${conflict.id}: ${conflict.reason}`);
    throw new Error('Resolve slug conflicts before writing. No documents were created.');
  }
  let created = 0;
  let skipped = 0;
  for (const record of plan.skips) {
    console.log(`  skip ${record.id}: ${record.reason}`);
    skipped += 1;
  }
  for (const record of plan.creates) {
    try {
      await client.createIfNotExists(toSanityDraft(record) as never);
      created += 1;
      console.log(`  created ${record.draftId}`);
    } catch (error) {
      console.error(`  failed ${record.draftId}: ${error instanceof Error ? error.message : String(error)}`);
      console.error('Rerun the same command after fixing the error; existing drafts are skipped.');
      process.exitCode = 1;
      return;
    }
  }
  const manifestOut = resolve(ROOT, 'migration/inventory/existing-ids.json');
  mkdirSync(resolve(manifestOut, '..'), { recursive: true });
  const docs = [...records].map((record) => ({ _id: record.publishedId, slug: record.result.slug }));
  writeFileSync(manifestOut, `${JSON.stringify({ documents: docs }, null, 2)}\n`, 'utf8');
  console.log(`Done. Created ${created} draft(s), skipped ${skipped}. Drafts stay unapproved until a coach confirms and publishes each one.`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
