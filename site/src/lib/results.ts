import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildPublicSearchIndex,
  coverageYears,
  formatDateLabel,
  formatPrecisionNote,
  resultPath,
  sortResultsByPosted,
  sortYearResults,
  teamAwardSummary,
  validatePublicResults,
  yearPath,
  type PublicSearchEntry,
  type TournamentResult,
} from '@lanier/shared/results';

export type { PublicSearchEntry, TournamentResult };
export {
  buildPublicSearchIndex,
  coverageYears,
  formatDateLabel,
  formatPrecisionNote,
  resultPath,
  sortResultsByPosted,
  sortYearResults,
  teamAwardSummary,
  yearPath,
};

const SNAPSHOT_PATH = fileURLToPath(new URL('../../../.generated/results.json', import.meta.url));

let cached: TournamentResult[] | null = null;

export function loadResults(): TournamentResult[] {
  if (!import.meta.env.DEV && cached) return cached;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
  } catch (error) {
    throw new Error(
      `Could not read the validated results snapshot at ${SNAPSHOT_PATH}. Run "npm run dev" or "npm run build" so scripts/prepare-results.ts creates it. (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  const validated = validatePublicResults(raw);
  if (!validated.ok) {
    throw new Error(`Results snapshot failed validation: ${JSON.stringify(validated.errors)}`);
  }
  if (!import.meta.env.DEV) cached = validated.results;
  return validated.results;
}

export function getRecentResults(limit = 3): TournamentResult[] {
  return sortResultsByPosted(loadResults()).slice(0, limit);
}

export function getResultsByYear(year: number): TournamentResult[] {
  return sortYearResults(loadResults().filter((result) => result.archiveYear === year));
}

export function getYearCounts(): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const year of coverageYears(loadResults())) counts[year] = 0;
  for (const result of loadResults()) counts[result.archiveYear] = (counts[result.archiveYear] ?? 0) + 1;
  return counts;
}

/** Limited browser search text built from validated public fields only. */
export function searchTextFor(result: TournamentResult): string {
  const entry: PublicSearchEntry = {
    slug: result.slug,
    title: result.title,
    archiveYear: result.archiveYear,
    dateLabel: formatDateLabel(result),
    location: result.location,
    eventLabels: result.eventGroups.map((group) => group.event),
    teamAwardLabels: result.teamAwards.map((award) => award.label),
    summary: result.summary,
  };
  return [
    entry.title,
    String(entry.archiveYear),
    entry.dateLabel,
    entry.location ?? '',
    ...entry.eventLabels,
    ...entry.teamAwardLabels,
    entry.summary,
  ]
    .join(' ')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}
