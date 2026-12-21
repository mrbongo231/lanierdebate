import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as legacyPdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseTournamentPdf, hasBlockingIssues, type PdfPageFragments, type PositionedFragment } from '../studio/lib/parse-tournament-pdf.ts';
import {
  MAX_PDF_BYTES,
  extractPositionedPages,
  validatePdfBytes,
  validatePdfInput,
  validatePdfMeta,
  type PdfJsLike,
} from '../studio/lib/read-pdf.ts';
import {
  buildDraftDocument,
  createMemoryDraftRepository,
  createPdfDraft,
  reviewFromCandidate,
  todayInChicago,
} from '../studio/lib/pdf-drafts.ts';

const expected = JSON.parse(readFileSync('tests/fixtures/reports/expected.json', 'utf8')) as {
  title: string;
  date: string;
  archiveYear: number;
  teamAwards: Array<{ label: string; placement: string | null }>;
  counts: { pages: number; groups: number; placements: number; leftGroups: number; leftRows: number; rightGroups: number; rightRows: number };
  groups: Array<{ event: string; rowCount: number }>;
  wrapped: { lipSync: string; readersTheatre: string[] };
  unapprovedEntrants: string[];
};

const pdfjs = legacyPdfjs as unknown as PdfJsLike;

function readBytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(file));
}

async function extractFixture(file: string) {
  return extractPositionedPages(pdfjs, readBytes(file));
}

async function parseFixture(file: string) {
  const extracted = await extractFixture(file);
  assert.equal(extracted.ok, true, extracted.ok ? '' : `${extracted.code}: ${extracted.message}`);
  if (!extracted.ok) throw new Error('extraction failed');
  return parseTournamentPdf(extracted.pages);
}

function frag(str: string, x: number, y: number, width = 100, height = 10, bold = false, italic = false): PositionedFragment {
  return { str, x, y, width, height, bold, italic };
}

function singlePage(lines: PositionedFragment[]): PdfPageFragments[] {
  return [{ width: 612, height: 792, items: lines }];
}

test('synthetic Woodlands-style PDF fills 20 groups and 45 rows with no retyping', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-woodlands.pdf');
  assert.equal(parsed.candidate.title, expected.title);
  assert.equal(parsed.candidate.startDate, expected.date);
  assert.equal(parsed.candidate.datePrecision, 'exact');
  assert.equal(parsed.candidate.archiveYear, expected.archiveYear);
  assert.deepEqual(
    parsed.candidate.teamAwards.map((award) => ({ label: award.label, placement: award.placement })),
    expected.teamAwards,
  );
  assert.equal(parsed.counts.pages, 1);
  assert.equal(parsed.counts.groups, 20);
  assert.equal(parsed.counts.placements, 45);
  assert.equal(parsed.counts.teamAwards, 1);
  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.candidate.multipleTournaments, false);
  assert.equal(hasBlockingIssues(parsed), false);

  // Order: all 11 left-column groups top to bottom, then all 9 right-column groups.
  assert.deepEqual(
    parsed.candidate.eventGroups.map((group) => group.event),
    expected.groups.map((group) => group.event),
  );
  assert.deepEqual(
    parsed.candidate.eventGroups.map((group) => group.placements.length),
    expected.groups.map((group) => group.rowCount),
  );
  assert.equal(parsed.candidate.eventGroups.slice(0, 11).reduce((sum, group) => sum + group.placements.length, 0), 26);
  assert.equal(parsed.candidate.eventGroups.slice(11).reduce((sum, group) => sum + group.placements.length, 0), 19);

  // Outcomes: numeric and round outcomes stay distinct.
  const congressional = parsed.candidate.eventGroups[0]!;
  assert.deepEqual(
    congressional.placements.map((placement) => placement.outcome),
    ['3rd', '5th', '8th', '9th', 'Finalist', 'Finalist'],
  );
  assert.equal(parsed.candidate.eventGroups[1]!.placements[0]!.outcome, 'Octafinalist');
  assert.equal(parsed.candidate.eventGroups[3]!.placements[1]!.outcome, 'Semifinalists');

  // Separate speaker award group and team entries stay together.
  const speakerAward = parsed.candidate.eventGroups.find((group) => group.event === 'Lincoln-Douglas Speaker Award')!;
  assert.equal(speakerAward.placements[0]!.outcome, '3rd');
  assert.equal(speakerAward.placements[0]!.sourceEntrantLabel, 'Gale Rivera');
  const publicForum = parsed.candidate.eventGroups.find((group) => group.event === 'Public Forum Debate')!;
  assert.equal(publicForum.placements[0]!.sourceEntrantLabel, 'Harper Singh & Indigo Tate');

  // Wrapped entries are joined once, under their own event.
  const lipSync = parsed.candidate.eventGroups.find((group) => group.event === 'Lip-Sync')!;
  assert.equal(lipSync.placements.length, 1);
  assert.equal(lipSync.placements[0]!.sourceEntrantLabel, expected.wrapped.lipSync);
  assert.equal(lipSync.placements[0]!.outcome, '5th');
  const readers = parsed.candidate.eventGroups.find((group) => group.event === 'Readers Theatre')!;
  assert.equal(readers.placements.length, 2);
  assert.deepEqual(
    readers.placements.map((placement) => placement.sourceEntrantLabel),
    expected.wrapped.readersTheatre,
  );
  assert.deepEqual(
    readers.placements.map((placement) => placement.outcome),
    ['2nd', '4th'],
  );

  // Nothing is approved for public display until the coach chooses.
  for (const group of parsed.candidate.eventGroups) {
    for (const placement of group.placements) {
      assert.equal(placement.entrantDisplay, null);
    }
  }
});

test('italic subsection notes stay under their event and wrapped outcomes stay separate', () => {
  const page = singlePage([
    frag('FALL CLASSIC - OCTOBER 24, 2025', 200, 46, 212, 11),
    frag('Public Forum Debate', 72, 89, 100, 10, true),
    frag('Close out at QF’s - placement based on seeding', 72, 102, 240, 10, false, true),
    frag('Ashwin Mohan & Akash Shah - 1st', 72, 115, 200),
    frag('Andreas Cousillas & Noel Mascarenhas -', 72, 128, 200),
    frag('Quarterfinalists', 72, 141, 80),
    frag('Extemporaneous Speaking', 72, 160, 140, 10, true),
    frag('Viren Keswani - 1st', 72, 173, 140),
  ]);
  const parsed = parseTournamentPdf(page);
  assert.equal(parsed.counts.groups, 2);
  assert.equal(parsed.counts.placements, 3);
  const publicForum = parsed.candidate.eventGroups[0]!;
  assert.equal(publicForum.event, 'Public Forum Debate');
  assert.equal(publicForum.note, 'Close out at QF’s - placement based on seeding');
  assert.deepEqual(
    publicForum.placements.map((row) => [row.sourceEntrantLabel, row.outcome]),
    [
      ['Ashwin Mohan & Akash Shah', '1st'],
      ['Andreas Cousillas & Noel Mascarenhas', 'Quarterfinalists'],
    ],
  );
  const extemp = parsed.candidate.eventGroups[1]!;
  assert.equal(extemp.event, 'Extemporaneous Speaking');
  assert.equal(extemp.note, null);
  assert.deepEqual(
    extemp.placements.map((row) => [row.sourceEntrantLabel, row.outcome]),
    [['Viren Keswani', '1st']],
  );
});

test('seeding subsections keep event headings and give bare names the subsection outcome', () => {
  const page = singlePage([
    frag('BELLAIRE FORENSIC TOURNAMENT - OCTOBER 2 & 3, 2026', 148, 46, 316, 11),
    frag('Novice Public Forum Debate', 72, 94, 160, 10, true),
    frag('Top 4 Places Based on Seeding', 72, 107, 180, 10, false, true),
    frag('Alex Guan & Viren Keswani - 1st', 72, 121, 200),
    frag('Austin Gao & Kyle Hu - 2nd', 72, 134, 200),
    frag('Non-Advancing Quarterfinalists Due To Seeding', 72, 147, 260, 10, false, true),
    frag('Andreas Cousillas & Noel Mascarenhas', 72, 160, 220),
    frag('Jackson Raygor & Emmett Stern', 72, 173, 220),
    frag('Ashwin Mohan & Akash Shah', 72, 186, 220),
    frag('Novice Lincoln-Douglas Debate', 72, 213, 180, 10, true),
    frag('Miles Luzuriaga - Quarterfinalist', 72, 226, 200),
  ]);
  const parsed = parseTournamentPdf(page);
  assert.equal(parsed.counts.groups, 2);
  assert.equal(parsed.counts.placements, 6);
  assert.equal(parsed.issues.some((issue) => issue.severity === 'error'), false);
  const pf = parsed.candidate.eventGroups[0]!;
  assert.equal(pf.event, 'Novice Public Forum Debate');
  assert.equal(pf.note, 'Top 4 Places Based on Seeding');
  assert.deepEqual(
    pf.placements.map((row) => [row.sourceEntrantLabel, row.outcome, row.note]),
    [
      ['Alex Guan & Viren Keswani', '1st', 'Top 4 Places Based on Seeding'],
      ['Austin Gao & Kyle Hu', '2nd', 'Top 4 Places Based on Seeding'],
      ['Andreas Cousillas & Noel Mascarenhas', 'Quarterfinalist', 'Non-Advancing Quarterfinalists Due To Seeding'],
      ['Jackson Raygor & Emmett Stern', 'Quarterfinalist', 'Non-Advancing Quarterfinalists Due To Seeding'],
      ['Ashwin Mohan & Akash Shah', 'Quarterfinalist', 'Non-Advancing Quarterfinalists Due To Seeding'],
    ],
  );
  const ld = parsed.candidate.eventGroups[1]!;
  assert.equal(ld.event, 'Novice Lincoln-Douglas Debate');
  assert.deepEqual(
    ld.placements.map((row) => [row.sourceEntrantLabel, row.outcome]),
    [['Miles Luzuriaga', 'Quarterfinalist']],
  );
});

test('one-column report parses cleanly', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-one-column.pdf');
  assert.equal(parsed.candidate.title, 'Riverbend Novice Classic');
  assert.equal(parsed.candidate.startDate, '2026-09-12');
  assert.deepEqual(parsed.candidate.teamAwards, [{ label: 'Sweepstakes', placement: '1st', note: null }]);
  assert.equal(parsed.counts.groups, 2);
  assert.equal(parsed.counts.placements, 3);
  assert.equal(parsed.issues.length, 0);
  assert.deepEqual(
    parsed.candidate.eventGroups.map((group) => group.event),
    ['Original Oratory', 'Public Forum Debate'],
  );
});

test('multipage report joins a continued column without mixing lanes', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-multipage.pdf');
  assert.equal(parsed.candidate.title, 'Lakeview Middle School Invitational');
  assert.equal(parsed.candidate.startDate, '2026-02-07');
  assert.equal(parsed.counts.pages, 2);
  assert.equal(parsed.counts.groups, 4);
  assert.equal(parsed.counts.placements, 8);
  assert.equal(parsed.issues.length, 0);
  assert.deepEqual(
    parsed.candidate.eventGroups.map((group) => group.event),
    ['Declamation', 'Poetry', 'Storytelling', 'Impromptu Speaking'],
  );
  const storytelling = parsed.candidate.eventGroups.find((group) => group.event === 'Storytelling')!;
  assert.equal(storytelling.placements.length, 3);
  assert.equal(storytelling.placements[2]!.sourceEntrantLabel, 'Hana Jung & Ike King');
  assert.equal(storytelling.placements[2]!.outcome, '3rd');
});

test('unfamiliar readable layout returns review issues instead of invented rows', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-unfamiliar.pdf');
  assert.equal(parsed.counts.placements, 0);
  assert.ok(parsed.issues.some((issue) => issue.type === 'unfamiliar-layout'));
  assert.ok(parsed.issues.some((issue) => issue.type === 'missing-date'));
  assert.ok(parsed.issues.length > 0);
});

test('scans, malformed files, oversized files and encryption return helpful errors', async () => {
  const scan = await extractFixture('tests/fixtures/reports/synthetic-scan.pdf');
  assert.equal(scan.ok, false);
  if (!scan.ok) {
    assert.equal(scan.code, 'no-text');
    assert.match(scan.message, /no selectable text/);
    assert.match(scan.message, /enter the result manually/);
  }

  const malformed = await extractFixture('tests/fixtures/reports/malformed.pdf');
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.equal(malformed.code, 'signature');
    assert.match(malformed.message, /not a valid PDF/);
  }

  // Valid header but broken body.
  const brokenBytes = new TextEncoder().encode('%PDF-1.4\nthis body is broken');
  const broken = await extractPositionedPages(pdfjs, brokenBytes);
  assert.equal(broken.ok, false);
  if (!broken.ok) {
    assert.equal(broken.code, 'invalid');
    assert.match(broken.message, /could not be read/);
  }

  // Encrypted PDF (simulated PasswordException from PDF.js).
  const encryptedPdfjs = {
    Util: { transform: () => [1, 0, 0, 1, 0, 0] },
    getDocument: () => ({ promise: Promise.reject(Object.assign(new Error('Password required'), { name: 'PasswordException' })) }),
  } as unknown as PdfJsLike;
  const encrypted = await extractPositionedPages(encryptedPdfjs, new TextEncoder().encode('%PDF-1.7 encrypted'));
  assert.equal(encrypted.ok, false);
  if (!encrypted.ok) {
    assert.equal(encrypted.code, 'encrypted');
    assert.match(encrypted.message, /password-protected/);
  }

  // Too many pages.
  const manyPagesPdfjs = {
    Util: { transform: () => [1, 0, 0, 1, 0, 0] },
    getDocument: () => ({ promise: Promise.resolve({ numPages: 41, getPage: async () => { throw new Error('not reached'); } }) }),
  } as unknown as PdfJsLike;
  const many = await extractPositionedPages(manyPagesPdfjs, new TextEncoder().encode('%PDF-1.4 many'));
  assert.equal(many.ok, false);
  if (!many.ok) assert.equal(many.code, 'too-many-pages');

  const pdfHeader = new TextEncoder().encode('%PDF-1.4 small');
  assert.equal(validatePdfMeta({ name: 'report.txt', size: 10 })?.code, 'extension');
  assert.equal(validatePdfMeta({ name: 'big.pdf', size: MAX_PDF_BYTES + 1 })?.code, 'oversized');
  assert.equal(validatePdfInput({ name: 'big.pdf', size: MAX_PDF_BYTES + 1, bytes: pdfHeader })?.code, 'oversized');
  assert.equal(validatePdfBytes(new Uint8Array())?.code, 'empty');
  assert.equal(validatePdfBytes(new TextEncoder().encode('plain text'))?.code, 'signature');
  assert.equal(validatePdfMeta({ name: 'normal.PDF', size: 1000 }), null);
});

test('rank lines, records, finalists, date lines and multiple tournaments are handled separately', () => {
  const recordPage = singlePage([
    frag('FALL CLASSIC - OCTOBER 24, 2025', 200, 46, 212, 11),
    frag('***1ST PLACE OVERALL***', 230, 60, 152, 11),
    frag('Public Forum Debate', 72, 89, 100),
    frag('Team Alpha - 1st', 72, 102, 100),
    frag('Team Beta - 7-1', 72, 115, 100),
    frag('Solo Speaker - Finalist', 72, 128, 100),
  ]);
  const record = parseTournamentPdf(recordPage);
  assert.equal(record.candidate.title, 'Fall Classic');
  assert.equal(record.candidate.startDate, '2025-10-24');
  assert.equal(record.candidate.eventGroups.length, 1);
  assert.equal(record.candidate.eventGroups[0]!.placements.length, 2);
  assert.deepEqual(
    record.candidate.eventGroups[0]!.placements.map((placement) => placement.outcome),
    ['1st', 'Finalist'],
  );
  assert.ok(record.issues.some((issue) => issue.type === 'record-not-placement'));
  assert.equal(record.counts.unmatchedLines, 1);

  // Separate date line and a named award without an ordinal.
  const separateDate = singlePage([
    frag('SPRING CLASSIC', 240, 46, 132, 11),
    frag('October 24, 2025', 250, 60, 112, 11),
    frag('OVERALL SCHOOL OF EXCELLENCE', 200, 74, 212, 11),
    frag('Original Oratory', 72, 100, 100),
    frag('Solo Speaker - Semifinalist', 72, 113, 120),
  ]);
  const parsedSeparate = parseTournamentPdf(separateDate);
  assert.equal(parsedSeparate.candidate.title, 'Spring Classic');
  assert.equal(parsedSeparate.candidate.startDate, '2025-10-24');
  assert.deepEqual(parsedSeparate.candidate.teamAwards, [
    { label: 'Overall School of Excellence', placement: null, note: null },
  ]);

  // Two different centered titles in one file block draft creation.
  const twoTournaments: PdfPageFragments[] = [
    { width: 612, height: 792, items: [frag('FIRST CLASSIC - OCTOBER 24, 2025', 190, 46, 232, 11), frag('Original Oratory', 72, 89, 100), frag('Speaker A - 1st', 72, 102, 100)] },
    { width: 612, height: 792, items: [frag('SECOND CLASSIC - OCTOBER 25, 2025', 180, 46, 252, 11), frag('Poetry', 72, 89, 100), frag('Speaker B - 2nd', 72, 102, 100)] },
  ];
  const multi = parseTournamentPdf(twoTournaments);
  assert.equal(multi.candidate.multipleTournaments, true);
  assert.equal(hasBlockingIssues(multi), true);
  assert.ok(multi.issues.some((issue) => issue.type === 'multiple-tournaments' && issue.severity === 'error'));
});

test('reviewed draft payload fills without retyping and omits unapproved entrant labels and PDF bytes', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-woodlands.pdf');
  const review = reviewFromCandidate(parsed.candidate, { postedOn: '2025-10-20', now: new Date('2025-10-20T15:00:00Z') });
  assert.equal(review.eventGroups.length, 20);
  assert.equal(review.eventGroups.reduce((sum, group) => sum + group.placements.length, 0), 45);
  assert.equal(review.teamAwards[0]!.label, 'Overall');
  assert.equal(review.teamAwards[0]!.placement, '3rd');
  assert.equal(review.startDate, '2025-10-18');
  assert.equal(review.completeness, 'complete');
  for (const group of review.eventGroups) {
    for (const placement of group.placements) {
      assert.equal(placement.approved, false);
      assert.equal(placement.entrantDisplay, null);
      assert.ok(placement.sourceEntrantLabel);
    }
  }

  // Approve exactly one display name.
  review.eventGroups[0]!.placements[0]!.approved = true;
  review.eventGroups[0]!.placements[0]!.entrantDisplay = 'Avery Stone';
  const built = buildDraftDocument(review);
  assert.equal(built.draftId, 'result-2025-10-18-2025-granite-ridge-middle-school-fall-classic');
  assert.equal(built.slug, '2025-granite-ridge-middle-school-fall-classic');
  const doc = built.document;
  assert.equal(doc._id, `drafts.${built.draftId}`);
  assert.equal(doc._type, 'tournamentResult');
  assert.equal(doc.approvedForPublicSite, false);
  assert.equal(doc.origin, 'coach');
  assert.equal(doc.completeness, 'complete');
  assert.equal(doc.postedOn, '2025-10-20');
  assert.equal(doc.startDate, '2025-10-18');
  assert.deepEqual(doc.slug, { _type: 'slug', current: built.slug });
  assert.equal((doc.eventGroups as unknown[]).length, 20);
  const totalPlacements = (doc.eventGroups as Array<{ placements: unknown[] }>).reduce((sum, group) => sum + group.placements.length, 0);
  assert.equal(totalPlacements, 45);

  const serialized = JSON.stringify(doc);
  assert.ok(serialized.includes('Avery Stone'), 'approved display name should be sent');
  assert.ok(!serialized.includes('sourceEntrantLabel'), 'raw review label field must not be sent');
  assert.ok(!serialized.includes('%PDF-'), 'raw PDF bytes must not be sent');
  assert.ok(!serialized.includes('Granite Ridge report file'));
  assert.ok(!serialized.includes('PDF_SOURCE_TEXT_SENTINEL'));
  for (const name of expected.unapprovedEntrants) {
    if (name === 'Avery Stone') continue;
    assert.ok(!serialized.includes(name), `unapproved entrant label was sent: ${name}`);
  }
  // Group 0 row 1 is unapproved and has no entrantDisplay key at all.
  const firstGroup = (doc.eventGroups as Array<{ placements: Array<Record<string, unknown>> }>)[0]!;
  assert.equal(firstGroup.placements[0]!.entrantDisplay, 'Avery Stone');
  assert.equal('entrantDisplay' in firstGroup.placements[1]!, false);
  assert.equal('entrantDisplay' in firstGroup.placements[2]!, false);
  // Public projection keeps only approved display names.
  assert.equal(built.publicResult.eventGroups[0]!.placements[0]!.entrantDisplay, 'Avery Stone');
  assert.equal(built.publicResult.eventGroups[0]!.placements[1]!.entrantDisplay, null);
});

test('re-upload finds the existing result instead of overwriting or duplicating', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-woodlands.pdf');
  const review = reviewFromCandidate(parsed.candidate, { postedOn: '2025-10-20' });
  const repo = createMemoryDraftRepository();

  const first = await createPdfDraft(repo, review, { postedOn: '2025-10-20' });
  assert.equal(first.outcome.status, 'created');
  assert.equal(repo.store.size, 1);
  assert.equal(repo.createCalls, 1);
  const storedBefore = JSON.stringify([...repo.store.values()]);

  // Second upload of the same report finds the draft, does not call create, does not overwrite.
  const second = await createPdfDraft(repo, review, { postedOn: '2025-10-21' });
  assert.equal(second.outcome.status, 'existing');
  assert.equal(second.outcome.documentId, first.outcome.documentId);
  assert.equal(second.outcome.matchedBy, 'id');
  assert.equal(repo.createCalls, 1);
  assert.equal(repo.store.size, 1);
  assert.equal(JSON.stringify([...repo.store.values()]), storedBefore);

  // A published version of the same result also matches.
  const publishedRepo = createMemoryDraftRepository();
  publishedRepo.addPublished(first.built.document);
  const againstPublished = await createPdfDraft(publishedRepo, review, { postedOn: '2025-10-22' });
  assert.equal(againstPublished.outcome.status, 'existing');
  assert.equal(publishedRepo.createCalls, 0);
  assert.equal(publishedRepo.store.size, 1);

  // A different title with the same date does not match by title+date; only slug/id or same title+date.
  const renamed = structuredClone(review);
  renamed.title = 'Granite Ridge Fall Classic';
  const renamedResult = await createPdfDraft(repo, renamed, { postedOn: '2025-10-23' });
  assert.equal(renamedResult.outcome.status, 'created');
  assert.equal(repo.store.size, 2);

  // Distinct slug option makes a separate entry when the coach chooses one.
  const distinct = structuredClone(review);
  distinct.slugOverride = '2025-granite-ridge-fall-classic-b';
  const distinctResult = await createPdfDraft(repo, distinct, { postedOn: '2025-10-23' });
  assert.equal(distinctResult.outcome.status, 'created');
  assert.equal(repo.store.size, 3);
});

test('failed save keeps the review usable and retry creates only one draft', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-woodlands.pdf');
  const review = reviewFromCandidate(parsed.candidate, { postedOn: '2025-10-20' });
  const repo = createMemoryDraftRepository();
  repo.failNextCreate = true;

  await assert.rejects(() => createPdfDraft(repo, review, { postedOn: '2025-10-20' }), /Simulated network failure/);
  assert.equal(repo.store.size, 0);
  // Review data is unchanged in memory.
  assert.equal(review.eventGroups.length, 20);
  assert.equal(review.title, 'Granite Ridge Middle School Fall Classic');

  const retry = await createPdfDraft(repo, review, { postedOn: '2025-10-20' });
  assert.equal(retry.outcome.status, 'created');
  assert.equal(repo.store.size, 1);
  const again = await createPdfDraft(repo, review, { postedOn: '2025-10-20' });
  assert.equal(again.outcome.status, 'existing');
  assert.equal(repo.store.size, 1);
  assert.equal(repo.createCalls, 2); // one failed attempt + one successful create
});

test('draft validation catches missing dates/titles and uses Chicago timezone default', async () => {
  const parsed = await parseFixture('tests/fixtures/reports/synthetic-woodlands.pdf');
  const review = reviewFromCandidate(parsed.candidate, { postedOn: '2025-10-20' });
  const noDate = structuredClone(review);
  noDate.startDate = null;
  assert.throws(() => buildDraftDocument(noDate), /Exact date precision/);
  const noTitle = structuredClone(review);
  noTitle.title = '   ';
  assert.throws(() => buildDraftDocument(noTitle));

  assert.equal(todayInChicago(new Date('2025-10-20T04:30:00Z')), '2025-10-19');
  assert.equal(todayInChicago(new Date('2025-10-20T05:30:00Z')), '2025-10-20');
  assert.equal(todayInChicago(new Date('2025-01-15T03:00:00Z')), '2025-01-14');

  const defaulted = reviewFromCandidate(parsed.candidate, { now: new Date('2025-10-20T15:00:00Z') });
  assert.equal(defaulted.postedOn, '2025-10-20');
  assert.equal(defaulted.archiveYear, 2025);
});
