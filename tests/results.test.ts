import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPublicSearchIndex,
  buildSlug,
  coverageYears,
  deriveDraftId,
  formatDateLabel,
  formatPrecisionNote,
  isValidSlug,
  resultSchema,
  sortResultsByPosted,
  sortYearResults,
  stripDraftsPrefix,
  validatePublicResults,
  type TournamentResult,
} from '@lanier/shared/results';
import { validateRedirects } from '../scripts/prepare-redirects.ts';

function base(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'recovered-2015-klein-oak-tournament',
    slug: '2015-klein-oak-tournament',
    title: 'Klein Oak Tournament',
    archiveYear: 2015,
    datePrecision: 'exact',
    startDate: '2015-10-24',
    endDate: null,
    eventMonth: null,
    postedOn: '2015-10-28',
    location: null,
    summary: '',
    teamAwards: [{ label: 'Sweepstakes', placement: '1st' }],
    eventGroups: [],
    origin: 'archive',
    completeness: 'partial',
    sources: [],
    ...overrides,
  };
}

test('accepts the reference record and normalizes missing optional fields', () => {
  const parsed = resultSchema.parse({
    ...base(),
    teamAwards: [{ label: 'Sweepstakes', placement: '1st' }],
    location: undefined,
    sources: undefined,
  });
  assert.equal(parsed.slug, '2015-klein-oak-tournament');
  assert.equal(parsed.location, null);
  assert.deepEqual(parsed.sources, []);
  assert.equal(parsed.completeness, 'partial');
});

test('accepts exact date range, month, year and unknown precision', () => {
  assert.equal(resultSchema.parse(base({ startDate: '2015-10-24', endDate: '2015-10-25' })).endDate, '2015-10-25');
  const month = resultSchema.parse(base({ datePrecision: 'month', startDate: null, eventMonth: '2018-11', archiveYear: 2018 }));
  assert.equal(month.eventMonth, '2018-11');
  const year = resultSchema.parse(base({ datePrecision: 'year', startDate: null, archiveYear: 2019 }));
  assert.equal(year.datePrecision, 'year');
  const unknown = resultSchema.parse(base({ datePrecision: 'unknown', startDate: null, archiveYear: 2020 }));
  assert.equal(unknown.datePrecision, 'unknown');
});

test('validates calendar dates, leap days and impossible dates', () => {
  assert.equal(resultSchema.safeParse(base({ archiveYear: 2024, startDate: '2024-02-29' })).success, true);
  assert.equal(resultSchema.safeParse(base({ archiveYear: 2023, startDate: '2023-02-29' })).success, false);
  assert.equal(resultSchema.safeParse(base({ startDate: '2025-04-31' })).success, false);
  assert.equal(resultSchema.safeParse(base({ startDate: '2015-13-01' })).success, false);
  assert.equal(
    resultSchema.safeParse(base({ datePrecision: 'month', startDate: null, eventMonth: '2018-13', archiveYear: 2018 })).success,
    false,
  );
  assert.equal(resultSchema.safeParse(base({ postedOn: '2015-02-30' })).success, false);
});

test('enforces date precision rules and archiveYear consistency', () => {
  const exactMissing = resultSchema.safeParse(base({ startDate: null }));
  assert.equal(exactMissing.success, false);
  const endBeforeStart = resultSchema.safeParse(base({ startDate: '2015-10-24', endDate: '2015-10-23' }));
  assert.equal(endBeforeStart.success, false);
  const yearMismatch = resultSchema.safeParse(base({ archiveYear: 2016 }));
  assert.equal(yearMismatch.success, false);
  const monthWithDay = resultSchema.safeParse(base({ datePrecision: 'month', eventMonth: '2018-11', startDate: '2018-11-03', archiveYear: 2018 }));
  assert.equal(monthWithDay.success, false);
  const yearWithMonth = resultSchema.safeParse(base({ datePrecision: 'year', startDate: null, eventMonth: '2019-04', archiveYear: 2019 }));
  assert.equal(yearWithMonth.success, false);
  const monthYearMismatch = resultSchema.safeParse(base({ datePrecision: 'month', startDate: null, eventMonth: '2018-11', archiveYear: 2019 }));
  assert.equal(monthYearMismatch.success, false);
});

test('rejects invalid, reserved and duplicate slugs and unknown fields', () => {
  assert.equal(isValidSlug('2015-klein-oak-tournament'), true);
  assert.equal(isValidSlug('2015-Klein'), false);
  assert.equal(isValidSlug('year'), false);
  assert.equal(isValidSlug('a--b'), false);
  assert.equal(isValidSlug('a'.repeat(101)), false);
  assert.equal(resultSchema.safeParse(base({ slug: 'Year' })).success, false);
  assert.equal(resultSchema.safeParse(base({ slug: '2015_bad' })).success, false);
  assert.equal(resultSchema.safeParse(base({ privateNote: 'FAKE_PRIVATE_NOTE_SENTINEL_DO_NOT_PUBLISH' })).success, false);
  const duplicated = validatePublicResults([base(), base({ id: 'other-id' })]);
  assert.equal(duplicated.ok, false);
  if (!duplicated.ok) {
    assert.ok(duplicated.errors.some((issue) => issue.path === 'slug' && issue.id === 'other-id'));
  }
});

test('requires a meaningful result and allows ties, co-champions and round labels', () => {
  const empty = resultSchema.safeParse(base({ summary: '', teamAwards: [] }));
  assert.equal(empty.success, false);
  const rich = resultSchema.parse(
    base({
      completeness: 'complete',
      teamAwards: [],
      eventGroups: [
        {
          event: 'Public Forum Debate',
          division: 'Novice',
          note: 'Pairs closed out the final round.',
          placements: [
            { outcome: 'Co-champions', entrantDisplay: null },
            { outcome: 'Co-champions', entrantDisplay: null },
            { outcome: 'Finalists', entrantDisplay: 'Approved Name' },
            { outcome: 'Semifinalists' },
            { outcome: 'Octafinalist' },
          ],
        },
      ],
    }),
  );
  assert.equal(rich.eventGroups[0]!.placements.length, 5);
  assert.equal(rich.eventGroups[0]!.note, 'Pairs closed out the final round.');
});

test('rejects non-HTTPS public source links', () => {
  assert.equal(resultSchema.safeParse(base({ sources: [{ label: 'Old', url: 'http://example.org/post' }] })).success, false);
  assert.equal(resultSchema.safeParse(base({ sources: [{ label: 'Good', url: 'https://example.org/post' }] })).success, true);
});

test('slug and draft ID helpers are stable', () => {
  assert.equal(buildSlug(2025, 'Woodlands Middle School Classic'), '2025-woodlands-middle-school-classic');
  assert.equal(buildSlug(2015, '  Klein Oak & Bellaire!  '), '2015-klein-oak-and-bellaire');
  assert.equal(buildSlug(2025, ''), '2025-tournament');
  assert.ok(buildSlug(2025, 'A'.repeat(300)).length <= 100);
  const a = deriveDraftId({ startDate: '2025-10-18', archiveYear: 2025, slug: '2025-granite-ridge' });
  const b = deriveDraftId({ startDate: '2025-10-18', archiveYear: 2025, slug: '2025-granite-ridge' });
  assert.equal(a, b);
  assert.equal(a, 'result-2025-10-18-2025-granite-ridge');
  assert.equal(deriveDraftId({ startDate: null, archiveYear: 2025, slug: '2025-undated' }), 'result-2025-undated-2025-undated');
  assert.equal(stripDraftsPrefix('drafts.result-1'), 'result-1');
  assert.equal(stripDraftsPrefix('result-1'), 'result-1');
});

test('date labels never shift a day and show precision', () => {
  const single = resultSchema.parse(base({ title: 'Woodlands', slug: '2025-woodlands' }));
  assert.equal(formatDateLabel(single), 'October 24, 2015');
  const range = resultSchema.parse(base({ startDate: '2015-10-24', endDate: '2015-10-25' }));
  assert.equal(formatDateLabel(range), 'October 24–25, 2015');
  const crossMonth = resultSchema.parse(base({ startDate: '2015-10-31', endDate: '2015-11-01' }));
  assert.equal(formatDateLabel(crossMonth), 'October 31 – November 1, 2015');
  const month = resultSchema.parse(base({ datePrecision: 'month', startDate: null, eventMonth: '2018-11', archiveYear: 2018 }));
  assert.equal(formatDateLabel(month), 'November 2018');
  assert.match(formatPrecisionNote(month) ?? '', /month/);
  const year = resultSchema.parse(base({ datePrecision: 'year', startDate: null, archiveYear: 2019 }));
  assert.equal(formatDateLabel(year), '2019');
  const unknown = resultSchema.parse(base({ datePrecision: 'unknown', startDate: null, archiveYear: 2020 }));
  assert.equal(formatDateLabel(unknown), 'Date not recorded');
  assert.match(formatPrecisionNote(unknown) ?? '', /2020 archive/);
});

test('sorting orders posted results and year results correctly', () => {
  const mk = (id: string, slug: string, postedOn: string | null, overrides: Partial<Record<string, unknown>> = {}) =>
    resultSchema.parse(base({ id, slug, postedOn, ...overrides }));
  const a = mk('a', '2025-a', '2025-11-17', { startDate: '2025-11-15', archiveYear: 2025 });
  const b = mk('b', '2025-b', '2025-10-29', { startDate: null, archiveYear: 2025, datePrecision: 'unknown' });
  const c = mk('c', '2020-c', null, { startDate: '2020-12-12', archiveYear: 2020 });
  const posted = sortResultsByPosted([c, b, a]);
  assert.deepEqual(posted.map((r) => r.id), ['a', 'b', 'c']);
  const fileOnly = mk('pdf', '2025-pdf', null, { startDate: '2025-11-15', archiveYear: 2025 });
  assert.deepEqual(sortResultsByPosted([b, fileOnly, a]).map((r) => r.id), ['a', 'pdf', 'b']);

  const known = mk('d', '2018-d', '2018-11-06', { startDate: '2018-11-10', archiveYear: 2018 });
  const month = mk('e', '2018-e', '2018-11-05', { startDate: null, eventMonth: '2018-11', datePrecision: 'month', archiveYear: 2018 });
  const yearOnly = mk('f', '2018-f', null, { startDate: null, datePrecision: 'year', archiveYear: 2018, title: 'Alpha Year' });
  const unknown = mk('g', '2018-g', null, { startDate: null, datePrecision: 'unknown', archiveYear: 2018, title: 'Beta Unknown' });
  const sorted = sortYearResults([unknown, yearOnly, month, known]);
  assert.deepEqual(sorted.map((r) => r.id), ['d', 'e', 'f', 'g']);
});

test('search index and coverage years avoid private fields', () => {
  const record = resultSchema.parse(
    base({
      summary: 'Public summary',
      eventGroups: [{ event: 'Original Oratory', placements: [{ outcome: '1st', entrantDisplay: 'Approved Entrant' }] }],
      sources: [{ label: 'Source', url: 'https://example.org/x' }],
    }),
  );
  const index = buildPublicSearchIndex([record]);
  const text = JSON.stringify(index);
  assert.ok(text.includes('Original Oratory'));
  assert.ok(!text.includes('Approved Entrant'));
  assert.ok(!text.includes('example.org'));
  assert.ok(!('entrantDisplay' in (index[0] as object)));
  const years = coverageYears([{ archiveYear: 2015 }, { archiveYear: 2018 }]);
  assert.deepEqual(years, [2015, 2016, 2017, 2018]);
});

test('redirect validation enforces observed paths, destinations, fragments and no loops', () => {
  const dist = mkdtempSync(join(tmpdir(), 'lanier-dist-'));
  mkdirSync(join(dist, 'join'), { recursive: true });
  mkdirSync(join(dist, 'resources'), { recursive: true });
  mkdirSync(join(dist, 'results/year/2024'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<html><body>home</body></html>');
  writeFileSync(join(dist, 'join/index.html'), '<html><body><section id="grade-6">x</section></body></html>');
  writeFileSync(join(dist, 'resources/index.html'), '<html><body><section id="tournament-forms">x</section></body></html>');
  writeFileSync(join(dist, 'results/year/2024/index.html'), '<html><body>2024</body></html>');

  const good = validateRedirects(
    [
      { from: '/6th-grade-debate.html', to: '/join/#grade-6' },
      { from: '/tournament-forms.html', to: '/resources/#tournament-forms' },
      {
        from: '/latest-lanier-speech--debate-news/2nd-place-sweeps-pf-semis-close-out-at-austin-hs',
        to: '/results/year/2024/',
      },
    ],
    dist,
  );
  assert.equal(good.ok, true, good.errors.join('; '));
  assert.equal(good.lines.length, 3);
  assert.ok(good.lines.every((line) => line.endsWith(' 301')));

  const missing = validateRedirects([{ from: '/6th-grade-debate.html', to: '/join/#grade-9' }], dist);
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((error) => error.includes('fragment')));
  const missingTarget = validateRedirects([{ from: '/6th-grade-debate.html', to: '/nowhere/' }], dist);
  assert.equal(missingTarget.ok, false);
  const unobserved = validateRedirects([{ from: '/made-up.html', to: '/' }], dist);
  assert.equal(unobserved.ok, false);
  const duplicate = validateRedirects(
    [
      { from: '/6th-grade-debate.html', to: '/join/' },
      { from: '/6th-grade-debate.html', to: '/resources/' },
    ],
    dist,
  );
  assert.equal(duplicate.ok, false);
  const loop = validateRedirects(
    [
      { from: '/6th-grade-debate.html', to: '/7th-grade-debate.html' },
      { from: '/7th-grade-debate.html', to: '/6th-grade-debate.html' },
    ],
    dist,
  );
  assert.equal(loop.ok, false);
  assert.ok(loop.errors.some((error) => error.includes('loop') || error.includes('chain')));
});

test('fixture and approved data validate and contain no synthetic PDF entrant labels or private sentinels', async () => {
  const { readFileSync } = await import('node:fs');
  const fixtures = JSON.parse(readFileSync('tests/fixtures/results.json', 'utf8')) as unknown;
  const validated = validatePublicResults(fixtures);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.results.length, 10);
    assert.equal(coverageYears(validated.results).at(-1), 2025);
    assert.equal(validated.results.some((r: TournamentResult) => r.slug === '2015-sample-city-invitational'), true);
  }
  const expected = JSON.parse(readFileSync('tests/fixtures/reports/expected.json', 'utf8')) as { unapprovedEntrants: string[] };
  const approved = readFileSync('migration/approved/results.ndjson', 'utf8');
  const fixtureText = readFileSync('tests/fixtures/results.json', 'utf8');
  const privateNote = readFileSync('tests/fixtures/private-note.txt', 'utf8').split('\n')[0]!;
  for (const source of [approved, fixtureText]) {
    assert.ok(!source.includes(privateNote), 'private sentinel leaked into migration data');
    for (const name of expected.unapprovedEntrants) {
      assert.ok(!source.includes(name), `unapproved entrant label leaked into migration data: ${name}`);
    }
    assert.ok(!source.includes('<script'), 'no HTML markup in public data');
  }
  const approvedLines = approved.split('\n').filter((line) => line.trim());
  const archive = validatePublicResults(approvedLines.map((line) => JSON.parse(line)));
  assert.equal(archive.ok, true, archive.ok ? '' : JSON.stringify(archive.errors));
  if (!archive.ok) return;
  assert.ok(archive.results.length >= 80);
  assert.ok(archive.results.every((r) => r.sources.length > 0));
  const historicalRows = archive.results.filter((r) => r.origin === 'archive').flatMap((r) => r.eventGroups.flatMap((g) => g.placements));
  assert.ok(historicalRows.length > 2_000);
  assert.ok(historicalRows.every((p) => p.entrantDisplay));
  const woodlands = archive.results.find((r) => r.slug === '2025-woodlands-middle-school-classic')!;
  assert.ok(woodlands.eventGroups.every((g) => g.placements.every((p) => p.entrantDisplay === null)));
});
