import { z } from 'zod';

/** First year covered by the recovered results archive. */
export const FIRST_ARCHIVE_YEAR = 2015;
export const SLUG_MAX_LENGTH = 100;
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(['year', 'search']);

export const PLACEMENT_OUTCOME_PATTERN =
  /^(?:\d+(?:st|nd|rd|th)(?:\s+place)?|champions?|co-champions?|runner-ups?|finalists?|semifinalists?|quarterfinalists?|octafinalists?|double octafinalists?|triple octafinalists?|alternates?|honorable mentions?|\d+(?:st|nd|rd|th)\s+alternates?)$/i;

export function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

export function isRealMonth(value: string): boolean {
  if (!/^\d{4}-\d{2}$/u.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

export function isValidSlug(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= SLUG_MAX_LENGTH &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value) &&
    !RESERVED_SLUGS.has(value)
  );
}

export function slugifyTitle(title: string): string {
  const base = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/['’]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .replace(/-{2,}/gu, '-');
  return base || 'tournament';
}

export function buildSlug(year: number, title: string): string {
  const prefix = `${year}-`;
  const room = SLUG_MAX_LENGTH - prefix.length;
  const titlePart = slugifyTitle(title).slice(0, room).replace(/-+$/u, '') || 'tournament';
  return `${prefix}${titlePart}`;
}

export function normalizeTitleForMatch(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
}

export function stripDraftsPrefix(id: string): string {
  return id.startsWith('drafts.') ? id.slice('drafts.'.length) : id;
}

export function deriveDraftId(input: { startDate?: string | null; archiveYear: number; slug: string }): string {
  const datePart = input.startDate && isRealCalendarDate(input.startDate) ? input.startDate : `${input.archiveYear}-undated`;
  const cleaned = `${datePart}-${input.slug}`.replace(/[^A-Za-z0-9._-]+/gu, '-');
  return `result-${cleaned}`.slice(0, 200);
}

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value && value.length > 0 ? value : null))
    .refine((value) => value === null || value.length <= max, 'Text is too long');

const isoDateString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, 'Use YYYY-MM-DD')
  .refine(isRealCalendarDate, 'Not a real calendar date');

const isoMonthString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}$/u, 'Use YYYY-MM')
  .refine(isRealMonth, 'Month must be 01-12');

export const slugSchema = trimmed(1, SLUG_MAX_LENGTH).refine(isValidSlug, {
  message: 'Slug must use lowercase ASCII words or digits separated by single hyphens and must not be a reserved word',
});

export const teamAwardSchema = z
  .object({
    label: trimmed(1, 120),
    placement: nullableText(60),
    note: nullableText(300),
  })
  .strict();

export const placementSchema = z
  .object({
    outcome: trimmed(1, 100),
    entrantDisplay: nullableText(160),
    note: nullableText(300),
  })
  .strict();

export const eventGroupSchema = z
  .object({
    event: trimmed(1, 120),
    division: nullableText(80),
    note: nullableText(400),
    placements: z
      .array(placementSchema)
      .nullish()
      .transform((value) => value ?? []),
  })
  .strict();

export const sourceSchema = z
  .object({
    label: trimmed(1, 140),
    url: z
      .string()
      .trim()
      .url()
      .refine((value) => {
        try {
          return new URL(value).protocol === 'https:';
        } catch {
          return false;
        }
      }, 'Public source URLs must use HTTPS'),
  })
  .strict();

export const resultSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9._-]+$/u, 'ID must use letters, digits, dots, underscores or hyphens'),
    slug: slugSchema,
    title: trimmed(1, 140),
    archiveYear: z.number().int().min(FIRST_ARCHIVE_YEAR).max(2200),
    datePrecision: z.enum(['exact', 'month', 'year', 'unknown']),
    startDate: isoDateString.nullish().transform((value) => value ?? null),
    endDate: isoDateString.nullish().transform((value) => value ?? null),
    eventMonth: isoMonthString.nullish().transform((value) => value ?? null),
    postedOn: isoDateString.nullish().transform((value) => value ?? null),
    location: nullableText(120),
    summary: z
      .string()
      .trim()
      .max(600)
      .nullish()
      .transform((value) => value ?? ''),
    teamAwards: z
      .array(teamAwardSchema)
      .nullish()
      .transform((value) => value ?? []),
    eventGroups: z
      .array(eventGroupSchema)
      .nullish()
      .transform((value) => value ?? []),
    origin: z.enum(['archive', 'coach']),
    completeness: z.enum(['complete', 'partial']),
    sources: z
      .array(sourceSchema)
      .nullish()
      .transform((value) => value ?? []),
  })
  .strict()
  .superRefine((result, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });

    if (result.datePrecision === 'exact') {
      if (!result.startDate) issue('startDate', 'Exact precision requires startDate');
      if (result.eventMonth) issue('eventMonth', 'Exact precision must not set eventMonth');
      if (result.startDate && result.endDate && result.endDate < result.startDate) {
        issue('endDate', 'endDate must be on or after startDate');
      }
      if (result.startDate && Number(result.startDate.slice(0, 4)) !== result.archiveYear) {
        issue('archiveYear', 'archiveYear must match the startDate year');
      }
    } else if (result.datePrecision === 'month') {
      if (!result.eventMonth) issue('eventMonth', 'Month precision requires eventMonth');
      if (result.startDate || result.endDate) issue('startDate', 'Month precision must not set day fields');
      if (result.eventMonth && Number(result.eventMonth.slice(0, 4)) !== result.archiveYear) {
        issue('archiveYear', 'archiveYear must match the eventMonth year');
      }
    } else {
      if (result.startDate || result.endDate || result.eventMonth) {
        issue('startDate', 'Year and unknown precision must not set date or month fields');
      }
    }

    if (result.postedOn && !isRealCalendarDate(result.postedOn)) {
      issue('postedOn', 'postedOn must be a real calendar date');
    }

    const hasPlacement = result.eventGroups.some((group) => group.placements.length > 0);
    if (!result.summary && result.teamAwards.length === 0 && !hasPlacement) {
      issue('summary', 'Add a summary, team award or placement');
    }
  });

export type TeamAward = z.infer<typeof teamAwardSchema>;
export type Placement = z.infer<typeof placementSchema>;
export type EventGroup = z.infer<typeof eventGroupSchema>;
export type PublicSource = z.infer<typeof sourceSchema>;
export type TournamentResult = z.infer<typeof resultSchema>;

export interface ValidationIssue {
  index: number;
  id: string | null;
  path: string;
  message: string;
}

export function validatePublicResults(
  input: unknown,
): { ok: true; results: TournamentResult[] } | { ok: false; errors: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  if (!Array.isArray(input)) {
    return { ok: false, errors: [{ index: -1, id: null, path: '', message: 'Results must be an array' }] };
  }
  const results: TournamentResult[] = [];
  const seenSlugs = new Map<string, number>();
  const seenIds = new Map<string, number>();

  input.forEach((raw, index) => {
    const id = raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string' ? (raw as { id: string }).id : null;
    const parsed = resultSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({ index, id, path: issue.path.join('.'), message: issue.message });
      }
      return;
    }
    const slugKey = parsed.data.slug;
    if (seenSlugs.has(slugKey)) {
      errors.push({ index, id: parsed.data.id, path: 'slug', message: `Duplicate slug "${slugKey}" (also at index ${seenSlugs.get(slugKey)})` });
    } else {
      seenSlugs.set(slugKey, index);
    }
    if (seenIds.has(parsed.data.id)) {
      errors.push({ index, id: parsed.data.id, path: 'id', message: `Duplicate id "${parsed.data.id}"` });
    } else {
      seenIds.set(parsed.data.id, index);
    }
    results.push(parsed.data);
  });

  return errors.length ? { ok: false, errors } : { ok: true, results };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function formatMonthDay(isoDate: string): { month: string; day: number; year: number } {
  const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
  return { month: MONTH_NAMES[month - 1] ?? '', day, year };
}

export function formatDateLabel(
  result: Pick<TournamentResult, 'datePrecision' | 'startDate' | 'endDate' | 'eventMonth' | 'archiveYear'>,
): string {
  if (result.datePrecision === 'exact' && result.startDate) {
    const start = formatMonthDay(result.startDate);
    if (result.endDate && result.endDate !== result.startDate) {
      const end = formatMonthDay(result.endDate);
      if (start.year === end.year && start.month === end.month) {
        return `${start.month} ${start.day}–${end.day}, ${start.year}`;
      }
      if (start.year === end.year) {
        return `${start.month} ${start.day} – ${end.month} ${end.day}, ${start.year}`;
      }
      return `${start.month} ${start.day}, ${start.year} – ${end.month} ${end.day}, ${end.year}`;
    }
    return `${start.month} ${start.day}, ${start.year}`;
  }
  if (result.datePrecision === 'month' && result.eventMonth) {
    const [year, month] = result.eventMonth.split('-').map(Number) as [number, number];
    return `${MONTH_NAMES[month - 1] ?? ''} ${year}`;
  }
  if (result.datePrecision === 'year') {
    return `${result.archiveYear}`;
  }
  return 'Date not recorded';
}

export function formatPrecisionNote(
  result: Pick<TournamentResult, 'datePrecision' | 'archiveYear'>,
): string | null {
  switch (result.datePrecision) {
    case 'month':
      return `Only the month of this tournament is recorded. It is filed under ${result.archiveYear}.`;
    case 'year':
      return `Only the year of this tournament is recorded (${result.archiveYear}).`;
    case 'unknown':
      return `The tournament date is not recorded. It is filed under the ${result.archiveYear} archive from its source post.`;
    default:
      return null;
  }
}

function eventSortKey(result: TournamentResult): string | null {
  if (result.datePrecision === 'exact' && result.startDate) return result.startDate;
  if (result.datePrecision === 'month' && result.eventMonth) return `${result.eventMonth}-00`;
  return null;
}

/** Order by report date, falling back to the event date when the report date is unavailable. */
export function sortResultsByPosted(results: TournamentResult[]): TournamentResult[] {
  return [...results].sort((a, b) => {
    const aDate = a.postedOn ?? eventSortKey(a) ?? `${a.archiveYear}-00-00`;
    const bDate = b.postedOn ?? eventSortKey(b) ?? `${b.archiveYear}-00-00`;
    return bDate.localeCompare(aDate) || a.slug.localeCompare(b.slug);
  });
}

/** Year page order: known event date descending, unknown/year at the bottom by title. */
export function sortYearResults(results: TournamentResult[]): TournamentResult[] {
  return [...results].sort((a, b) => {
    const aEvent = eventSortKey(a);
    const bEvent = eventSortKey(b);
    if (aEvent === null && bEvent === null) {
      return a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug);
    }
    if (aEvent === null) return 1;
    if (bEvent === null) return -1;
    if (aEvent !== bEvent) return bEvent.localeCompare(aEvent);
    return a.slug.localeCompare(b.slug);
  });
}

export function teamAwardSummary(result: TournamentResult): string | null {
  const first = result.teamAwards[0];
  if (!first) return null;
  const label = first.label;
  const placement = first.placement ? `${first.placement} ` : '';
  return placement ? `${placement}${label.charAt(0).toUpperCase()}${label.slice(1)}` : label;
}

export interface PublicSearchEntry {
  slug: string;
  title: string;
  archiveYear: number;
  dateLabel: string;
  location: string | null;
  eventLabels: string[];
  teamAwardLabels: string[];
  summary: string;
}

/**
 * Limited browser search index built from validated public records.
 * Excludes placement names, entrant displays, notes, sources and raw source text.
 */
export function buildPublicSearchIndex(results: TournamentResult[]): PublicSearchEntry[] {
  return results.map((result) => ({
    slug: result.slug,
    title: result.title,
    archiveYear: result.archiveYear,
    dateLabel: formatDateLabel(result),
    location: result.location,
    eventLabels: result.eventGroups.map((group) => group.event),
    teamAwardLabels: result.teamAwards.map((award) => award.label),
    summary: result.summary,
  }));
}

export function resultPath(slug: string): string {
  return `/results/${slug}/`;
}

export function yearPath(year: number): string {
  return `/results/year/${year}/`;
}

export function coverageYears(results: Pick<TournamentResult, 'archiveYear'>[]): number[] {
  const newest = results.reduce((max, result) => Math.max(max, result.archiveYear), FIRST_ARCHIVE_YEAR);
  const years: number[] = [];
  for (let year = FIRST_ARCHIVE_YEAR; year <= newest; year += 1) years.push(year);
  return years;
}
