import type { SanityClient } from '@sanity/client';
import {
  buildSlug,
  deriveDraftId,
  isValidSlug,
  normalizeTitleForMatch,
  resultSchema,
  stripDraftsPrefix,
  type TournamentResult,
} from '@lanier/shared/results';
import type { ParsedCandidate } from './parse-tournament-pdf';

export interface ReviewedPlacement {
  outcome: string;
  /** Printed entrant label kept in memory for review only. Never sent to the CMS. */
  sourceEntrantLabel: string | null;
  entrantDisplay: string | null;
  approved: boolean;
  note: string | null;
  omit?: boolean;
}

export interface ReviewedGroup {
  event: string;
  division: string | null;
  note: string | null;
  placements: ReviewedPlacement[];
  omit?: boolean;
}

export interface ReviewedAward {
  label: string;
  placement: string | null;
  note: string | null;
}

export interface ReviewedResult {
  title: string;
  datePrecision: 'exact' | 'month' | 'year' | 'unknown';
  startDate: string | null;
  endDate: string | null;
  eventMonth: string | null;
  archiveYear: number;
  postedOn: string | null;
  location: string | null;
  summary: string;
  teamAwards: ReviewedAward[];
  eventGroups: ReviewedGroup[];
  completeness: 'complete' | 'partial';
  /** Optional reviewed slug chosen by the coach when a distinct entry is needed. */
  slugOverride?: string | null;
}

export interface ReviewedOptions {
  postedOn?: string;
  slugOverride?: string | null;
  completeness?: 'complete' | 'partial';
  now?: Date;
}

/** Calendar day in America/Chicago (coach timezone). */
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

export function reviewFromCandidate(candidate: ParsedCandidate, options: ReviewedOptions = {}): ReviewedResult {
  const now = options.now ?? new Date();
  const postedOn = options.postedOn ?? todayInChicago(now);
  const archiveYear = candidate.archiveYear ?? Number(postedOn.slice(0, 4));
  return {
    title: candidate.title,
    datePrecision: candidate.datePrecision,
    startDate: candidate.startDate,
    endDate: candidate.endDate,
    eventMonth: candidate.eventMonth,
    archiveYear,
    postedOn,
    location: null,
    summary: '',
    teamAwards: candidate.teamAwards.map((award) => ({ label: award.label, placement: award.placement, note: award.note })),
    eventGroups: candidate.eventGroups.map((group) => ({
      event: group.event,
      division: group.division,
      note: group.note,
      placements: group.placements.map((placement) => ({
        outcome: placement.outcome,
        sourceEntrantLabel: placement.sourceEntrantLabel,
        entrantDisplay: null,
        approved: false,
        note: placement.note,
        omit: false,
      })),
    })),
    completeness: options.completeness ?? 'complete',
    slugOverride: options.slugOverride ?? null,
  };
}

export function resolveSlug(review: ReviewedResult): string {
  const override = review.slugOverride?.trim();
  if (override) return override;
  return buildSlug(review.archiveYear, review.title || 'tournament');
}

export interface DraftIdentity {
  draftId: string;
  publishedId: string;
  slug: string;
  title: string;
  normalizedTitle: string;
  dateKey: string;
  startDate: string | null;
  archiveYear: number;
  /** True when the coach chose a distinct slug, so title+date alone must not force the existing record. */
  customSlug: boolean;
}

export interface ExistingRecord {
  id: string;
  slug: string;
  title: string;
  startDate?: string | null;
  eventMonth?: string | null;
  archiveYear?: number | null;
  datePrecision?: string | null;
}

export interface DraftRepository {
  findExisting(identity: DraftIdentity): Promise<ExistingRecord[]>;
  createIfNotExists(document: Record<string, unknown>): Promise<{ id: string }>;
}

export interface BuildDraftOptions {
  postedOn?: string;
  slugOverride?: string | null;
  now?: Date;
}

export interface BuiltDraft {
  draftId: string;
  publishedId: string;
  slug: string;
  identity: DraftIdentity;
  /** Sanity document payload with drafts. prefix. Contains only reviewed public fields. */
  document: Record<string, unknown>;
  /** Validated public projection (unapproved display names are null). */
  publicResult: TournamentResult;
}

function cleanNullable(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : null;
}

function slugForKey(prefix: string, index: number): string {
  return `${prefix}-${index}`;
}

/**
 * Normalize reviewed fields into the shared schema and a minimal Sanity draft payload.
 * Unapproved entrant labels are omitted entirely from the CMS write.
 */
export function buildDraftDocument(review: ReviewedResult, options: BuildDraftOptions = {}): BuiltDraft {
  const now = options.now ?? new Date();
  const postedOn = cleanNullable(options.postedOn ?? review.postedOn) ?? todayInChicago(now);
  const title = review.title.trim();
  const slug = (options.slugOverride ?? review.slugOverride ?? '').trim() || buildSlug(review.archiveYear, title || 'tournament');
  if (!isValidSlug(slug)) {
    throw new Error('The slug is not valid. Use lowercase letters, digits and single hyphens.');
  }
  const datePrecision = review.datePrecision;
  const startDate = datePrecision === 'exact' ? cleanNullable(review.startDate) : null;
  const endDate = datePrecision === 'exact' ? cleanNullable(review.endDate) : null;
  const eventMonth = datePrecision === 'month' ? cleanNullable(review.eventMonth) : null;
  if (datePrecision === 'exact' && !startDate) {
    throw new Error('Exact date precision needs a tournament date, or mark the date unknown.');
  }
  if (datePrecision === 'month' && !eventMonth) {
    throw new Error('Month precision needs a month (YYYY-MM), or mark the date unknown.');
  }

  const archiveYear =
    datePrecision === 'exact' && startDate
      ? Number(startDate.slice(0, 4))
      : datePrecision === 'month' && eventMonth
        ? Number(eventMonth.slice(0, 4))
        : review.archiveYear;

  const draftId = deriveDraftId({ startDate, archiveYear, slug });
  const publishedId = draftId;
  const customSlug = Boolean((options.slugOverride ?? review.slugOverride ?? '').trim());

  const teamAwards = review.teamAwards
    .map((award) => ({
      label: award.label.trim(),
      placement: cleanNullable(award.placement),
      note: cleanNullable(award.note),
    }))
    .filter((award) => award.label.length > 0);

  const eventGroupsPayload: Record<string, unknown>[] = [];
  const eventGroupsPublic: TournamentResult['eventGroups'] = [];
  review.eventGroups.forEach((group) => {
    if (group.omit) return;
    const event = group.event.trim();
    if (!event) return;
    const placementsPayload: Record<string, unknown>[] = [];
    const placementsPublic: TournamentResult['eventGroups'][number]['placements'] = [];
    group.placements.forEach((placement) => {
      if (placement.omit) return;
      const outcome = placement.outcome.trim();
      if (!outcome) return;
      const index = placementsPayload.length;
      const payload: Record<string, unknown> = {
        _type: 'placement',
        _key: `placement-${eventGroupsPayload.length}-${index}`,
        outcome,
        note: cleanNullable(placement.note),
      };
      let displayName: string | null = null;
      if (placement.approved) {
        const candidateName = cleanNullable(placement.entrantDisplay) ?? cleanNullable(placement.sourceEntrantLabel);
        if (candidateName) {
          displayName = candidateName;
          // Only approved display names are sent. Unapproved labels are omitted entirely.
          payload.entrantDisplay = displayName;
        }
      }
      placementsPayload.push(payload);
      placementsPublic.push({ outcome, entrantDisplay: displayName, note: cleanNullable(placement.note) });
    });
    if (!placementsPayload.length && !group.note) return;
    eventGroupsPayload.push({
      _type: 'eventGroup',
      _key: slugForKey('group', eventGroupsPayload.length),
      event,
      division: cleanNullable(group.division),
      note: cleanNullable(group.note),
      placements: placementsPayload,
    });
    eventGroupsPublic.push({
      event,
      division: cleanNullable(group.division),
      note: cleanNullable(group.note),
      placements: placementsPublic,
    });
  });

  const publicResult = resultSchema.parse({
    id: draftId,
    slug,
    title,
    archiveYear,
    datePrecision,
    startDate,
    endDate,
    eventMonth,
    postedOn,
    location: cleanNullable(review.location),
    summary: review.summary.trim(),
    teamAwards: teamAwards.map((award) => ({ ...award })),
    eventGroups: eventGroupsPublic,
    origin: 'coach',
    completeness: review.completeness === 'partial' ? 'partial' : 'complete',
    sources: [],
  });

  const document: Record<string, unknown> = {
    _id: `drafts.${draftId}`,
    _type: 'tournamentResult',
    title: publicResult.title,
    slug: { _type: 'slug', current: publicResult.slug },
    archiveYear: publicResult.archiveYear,
    datePrecision: publicResult.datePrecision,
    startDate: publicResult.startDate,
    endDate: publicResult.endDate,
    eventMonth: publicResult.eventMonth,
    postedOn: publicResult.postedOn,
    location: publicResult.location,
    summary: publicResult.summary,
    teamAwards: publicResult.teamAwards.map((award, index) => ({
      _type: 'teamAward',
      _key: slugForKey('award', index),
      ...award,
    })),
    eventGroups: eventGroupsPayload,
    origin: 'coach',
    completeness: publicResult.completeness,
    approvedForPublicSite: false,
    sources: [],
  };

  const dateKey = startDate ?? eventMonth ?? String(archiveYear);
  const identity: DraftIdentity = {
    draftId,
    publishedId,
    slug,
    title,
    normalizedTitle: normalizeTitleForMatch(title),
    dateKey,
    startDate,
    archiveYear,
    customSlug,
  };

  return { draftId, publishedId, slug, identity, document, publicResult };
}

export interface CreateDraftOutcome {
  status: 'existing' | 'created';
  documentId: string;
  slug: string;
  draftId: string;
  matchedBy?: 'id' | 'slug' | 'title-date';
}

function existingMatches(identity: DraftIdentity, record: ExistingRecord): boolean {
  const id = stripDraftsPrefix(String(record.id ?? ''));
  if (id === identity.publishedId || id === identity.draftId) return true;
  if (record.slug && record.slug === identity.slug) return true;
  if (identity.customSlug) return false;
  const recordDate = cleanNullable(record.startDate) ?? cleanNullable(record.eventMonth) ?? (record.archiveYear ? String(record.archiveYear) : null);
  if (!record.title || !recordDate) return false;
  return normalizeTitleForMatch(record.title) === identity.normalizedTitle && recordDate === identity.dateKey;
}

function matchReason(identity: DraftIdentity, record: ExistingRecord): CreateDraftOutcome['matchedBy'] {
  const id = stripDraftsPrefix(String(record.id ?? ''));
  if (id === identity.publishedId || id === identity.draftId) return 'id';
  if (record.slug && record.slug === identity.slug) return 'slug';
  return 'title-date';
}

/**
 * Find an existing result (draft or published) or create one draft with createIfNotExists.
 * Re-uploading the same report never overwrites an existing document or makes a duplicate.
 */
export async function createPdfDraft(
  repository: DraftRepository,
  review: ReviewedResult,
  options: BuildDraftOptions = {},
): Promise<{ outcome: CreateDraftOutcome; built: BuiltDraft }> {
  const built = buildDraftDocument(review, options);
  const existing = await repository.findExisting(built.identity);
  const match = existing.filter((record) => existingMatches(built.identity, record));
  if (match.length > 0) {
    const ordered = [
      ...match.filter((record) => matchReason(built.identity, record) === 'id'),
      ...match.filter((record) => matchReason(built.identity, record) === 'slug'),
      ...match.filter((record) => matchReason(built.identity, record) === 'title-date'),
    ];
    const chosen = ordered[0]!;
    return {
      outcome: {
        status: 'existing',
        documentId: stripDraftsPrefix(String(chosen.id)),
        slug: chosen.slug || built.slug,
        draftId: built.draftId,
        matchedBy: matchReason(built.identity, chosen),
      },
      built,
    };
  }
  const created = await repository.createIfNotExists(built.document);
  return {
    outcome: {
      status: 'created',
      documentId: stripDraftsPrefix(String(created.id)),
      slug: built.slug,
      draftId: built.draftId,
    },
    built,
  };
}

/** Sanity adapter for the coach Studio (uses the signed-in session's client). */
export function createSanityDraftRepository(client: SanityClient): DraftRepository {
  return {
    async findExisting(identity) {
      const query = `*[_type == "tournamentResult" && (
        _id == $draftId || _id == $publishedId ||
        slug.current == $slug ||
        (lower(title) == $titleLower && coalesce(startDate, eventMonth, toString(archiveYear)) == $dateKey)
      )] | order(_id asc)[0...10] {
        _id, "slug": slug.current, title, startDate, eventMonth, archiveYear, datePrecision
      }`;
      return client.fetch<ExistingRecord[]>(
        query,
        {
          draftId: `drafts.${identity.draftId}`,
          publishedId: identity.publishedId,
          slug: identity.slug,
          titleLower: identity.normalizedTitle,
          dateKey: identity.dateKey,
        },
        { perspective: 'raw' } as never,
      );
    },
    async createIfNotExists(document) {
      const result = await client.createIfNotExists(document as never);
      return { id: String(result._id) };
    },
  };
}

export interface MemoryRepository extends DraftRepository {
  store: Map<string, Record<string, unknown>>;
  createCalls: number;
  failNextCreate: boolean;
  publishedIds: Set<string>;
  addPublished(document: Record<string, unknown>): void;
}

/** In-memory repository used by tests (and local workflow checks without a Sanity account). */
export function createMemoryDraftRepository(seed: Record<string, unknown>[] = []): MemoryRepository {
  const store = new Map<string, Record<string, unknown>>();
  const publishedIds = new Set<string>();
  for (const doc of seed) {
    const id = String(doc._id ?? '');
    store.set(id, structuredClone(doc));
    if (!id.startsWith('drafts.')) publishedIds.add(id);
  }
  const repository: MemoryRepository = {
    store,
    createCalls: 0,
    failNextCreate: false,
    publishedIds,
    addPublished(document) {
      const id = String(document._id ?? '').replace(/^drafts\./u, '');
      publishedIds.add(id);
      store.set(id, structuredClone(document));
    },
    async findExisting(identity) {
      const records: ExistingRecord[] = [];
      for (const doc of store.values()) {
        const slug =
          doc.slug && typeof doc.slug === 'object'
            ? String((doc.slug as { current?: string }).current ?? '')
            : String(doc.slug ?? '');
        records.push({
          id: String(doc._id ?? ''),
          slug,
          title: String(doc.title ?? ''),
          startDate: (doc.startDate as string | null | undefined) ?? null,
          eventMonth: (doc.eventMonth as string | null | undefined) ?? null,
          archiveYear: (doc.archiveYear as number | null | undefined) ?? null,
          datePrecision: (doc.datePrecision as string | null | undefined) ?? null,
        });
      }
      return records.filter((record) => existingMatches(identity, record));
    },
    async createIfNotExists(document) {
      repository.createCalls += 1;
      if (repository.failNextCreate) {
        repository.failNextCreate = false;
        throw new Error('Simulated network failure');
      }
      const id = String(document._id ?? '');
      const existing = store.get(id);
      if (existing) return { id: String(existing._id) };
      store.set(id, structuredClone(document));
      return { id };
    },
  };
  return repository;
}

