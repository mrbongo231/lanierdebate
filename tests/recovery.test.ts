import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalizeLegacyUrl,
  classifyPost,
  dedupePosts,
  extractFromHtmlFiles,
  extractResultSuggestions,
  readWeeblyPosts,
} from '../scripts/extract-results.ts';
import {
  buildExistingIndex,
  parseApprovedNdjson,
  planImport,
  toSanityDraft,
} from '../scripts/make-import.ts';
import { discoverLocalSources, readSourcesCsv, writeSourcesCsv } from '../scripts/recover-inventory.ts';
import { parsePublishedGroups, restoreEntrants } from '../scripts/restore-results.ts';

const archiveHtml = readFileSync('tests/fixtures/html/archive.html', 'utf8');
const permalinkHtml = readFileSync('tests/fixtures/html/permalink.html', 'utf8');

test('restoration keeps pairs, separates joined rows, and leaves conflicting captures for review', () => {
  const body = 'Public Forum: Novice\nSample Entrant & Example Partner - Quarterfinalists\nProse\nFirst Entrant - 1st Second Entrant - 3rd';
  const parsed = parsePublishedGroups(body);
  assert.deepEqual(parsed[0], { event: 'Public Forum', division: 'Novice', rows: [{ entrant: 'Sample Entrant & Example Partner', outcome: 'Quarterfinalists' }] });
  assert.deepEqual(parsed[1]?.rows, [{ entrant: 'First Entrant', outcome: '1st' }, { entrant: 'Second Entrant', outcome: '3rd' }]);

  const { records } = parseApprovedNdjson(readFileSync('migration/approved/results.ndjson', 'utf8'));
  const seed = records[0]!.result;
  const result = { ...seed, eventGroups: [{ event: 'Prose', division: null, note: null, placements: [{ outcome: '3rd', entrantDisplay: null, note: null }] }] };
  const identity = { slug: result.slug, title: 'Example posted results', date: '2015-07-08' };
  const post = { ...identity, body, source: 'https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/07-2015' };
  const restored = restoreEntrants([result], [identity], [post]);
  assert.equal(restored.report[0]?.rowsAdded, 1);
  assert.equal(restored.report[0]?.namesAdded, 2);
  assert.equal(restoreEntrants(restored.results, [identity], [post]).report[0]?.namesAdded, 0);
  const conflicting = restoreEntrants([result], [identity], [post, { ...post, body: body.replace('Second Entrant', 'Different Entrant') }]);
  assert.equal(conflicting.report[0]?.groupsNeedingReview, 1);
  assert.equal(conflicting.results[0]?.eventGroups[0]?.placements[0]?.entrantDisplay, null);
});

test('readWeeblyPosts extracts posts, splits line breaks, ignores sidebar and flags image-only posts', () => {
  const { posts, issues } = readWeeblyPosts(archiveHtml, 'SRC');
  assert.equal(posts.length, 5);
  assert.equal(posts[0]!.id, '502899028412610311');
  assert.equal(posts[0]!.title, 'Klein Oak results');
  assert.ok(posts[0]!.lines.includes('Public Forum: Novice'));
  assert.ok(posts[0]!.lines.includes('Camila Sample - 7-1'));
  assert.ok(posts[0]!.attachmentHrefs.some((href) => href.includes('results-photo.jpg')));
  assert.ok(!posts.some((post) => post.title.includes('TJSDA State Sweepstakes')));
  assert.ok(issues.some((issue) => issue.type === 'needs-manual-reading' && issue.postId === '404040404040404040'));
});

test('readWeeblyPosts reports pages without post wrappers for manual review', () => {
  const html = readFileSync('tests/fixtures/html/no-posts.html', 'utf8');
  const { posts, issues } = readWeeblyPosts(html, 'OLD');
  assert.equal(posts.length, 0);
  assert.ok(issues.some((issue) => issue.type === 'no-blog-posts-found'));
});

test('dedupePosts merges replayed permalink replicas and keeps repeated tournaments in different years', () => {
  const archive = readWeeblyPosts(archiveHtml, 'ARCHIVE');
  const permalink = readWeeblyPosts(permalinkHtml, 'PERMALINK');
  const { merged, mergedCount } = dedupePosts([...archive.posts, ...permalink.posts]);
  assert.equal(mergedCount, 1);
  assert.equal(merged.length, 5);
  const klein2025 = merged.find((post) => post.id === '502899028412610311')!;
  assert.deepEqual(klein2025.sourceIds.sort(), ['ARCHIVE', 'PERMALINK']);
  const klein2018 = merged.find((post) => post.id === '606060606060606060')!;
  assert.equal(klein2018.title, 'Klein Oak results');
  assert.notEqual(klein2025.id, klein2018.id);
});

test('canonicalizeLegacyUrl unwraps Wayback prefixes, percent-encoding and fragments', () => {
  assert.equal(
    canonicalizeLegacyUrl(
      'https://web.archive.org/web/20260819210335id_/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/klein-oak-results/#comments',
    ),
    '/latest-lanier-speech--debate-news/klein-oak-results',
  );
  assert.equal(
    canonicalizeLegacyUrl('https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/%73pring-classic'),
    '/latest-lanier-speech--debate-news/spring-classic',
  );
  assert.equal(
    canonicalizeLegacyUrl('http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/klein%2Doak-results?utm=1'),
    '/latest-lanier-speech--debate-news/klein-oak-results',
  );
  assert.equal(canonicalizeLegacyUrl('https://example.org/other'), null);
  assert.equal(canonicalizeLegacyUrl(null), null);
});

test('suggestions group by division and keep 7-1 as a record, not an award', () => {
  const post = readWeeblyPosts(archiveHtml, 'SRC').posts[0]!;
  const suggestions = extractResultSuggestions(post);
  const placement = suggestions.find((item) => item.sourceLine.includes('Harper Sample'));
  assert.ok(placement);
  assert.equal(placement!.kind, 'placement');
  assert.equal(placement!.event, 'Public Forum');
  assert.equal(placement!.division, 'Novice');
  assert.equal(placement!.outcome, 'Semifinalists');
  const finalist = suggestions.find((item) => item.sourceLine.includes('Dev Sample'));
  assert.equal(finalist!.kind, 'placement');
  assert.equal(finalist!.outcome, 'Finalist');
  const record = suggestions.find((item) => item.sourceLine.includes('7-1'));
  assert.ok(record);
  assert.equal(record!.kind, 'record');
  assert.equal(record!.outcome, null);
  assert.equal(suggestions.filter((item) => item.kind === 'placement').length, 2);
});

test('classifies result, notice/resource and mixed posts and records corruption issues', () => {
  const { posts } = readWeeblyPosts(archiveHtml, 'SRC');
  assert.equal(classifyPost(posts[0]!), 'result');
  assert.equal(classifyPost(posts[1]!), 'mixed');
  const { merged } = dedupePosts(posts);
  const recordPost = merged.find((post) => post.id === '502899028412610311')!;
  assert.ok(recordPost.issueTypes.includes('round-record'));
  const photoPost = merged.find((post) => post.id === '404040404040404040')!;
  assert.ok(photoPost.issueTypes.includes('image-only-post'));
  const mojibakePost = merged.find((post) => post.id === '505050505050505050')!;
  assert.ok(mojibakePost.issueTypes.includes('mojibake'));
  assert.equal(classifyPost(mojibakePost), 'result');
});

test('extractFromHtmlFiles reads a directory of saved HTML and merges duplicates', () => {
  const result = extractFromHtmlFiles('tests/fixtures/html');
  // 5 posts in archive.html + 1 in permalink.html = 6 read; 1 merged; no-posts adds an issue.
  assert.equal(result.postCount, 6);
  assert.equal(result.candidates.length, 5);
  assert.equal(result.mergedCount, 1);
  assert.ok(result.issues.some((issue) => issue.type === 'no-blog-posts-found'));
  assert.ok(result.issues.some((issue) => issue.type === 'needs-manual-reading'));
});

test('make-import validates approved NDJSON, derives drafts and is idempotent', () => {
  const ndjson = readFileSync('migration/approved/results.ndjson', 'utf8');
  const { records, errors } = parseApprovedNdjson(ndjson);
  assert.deepEqual(errors, []);
  assert.ok(records.length >= 80);
  const draft = toSanityDraft(records[0]!);
  assert.equal(draft._id, 'drafts.recovered-2015-nsda-middle-school-nationals');
  assert.equal(draft._type, 'tournamentResult');
  assert.equal(draft.approvedForPublicSite, false);
  assert.deepEqual(draft.slug, { _type: 'slug', current: '2015-nsda-middle-school-nationals' });
  const awards = draft.teamAwards as Array<Record<string, unknown>>;
  assert.ok(awards[0]!._key && awards[0]!._type === 'teamAward');
  const groups = draft.eventGroups as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(groups));
  assert.ok(!JSON.stringify(draft).includes('sourceEntrantLabel'));

  const emptyExisting = { draftIds: new Set<string>(), publishedIds: new Set<string>(), slugsByPublishedId: new Map<string, string>() };
  const first = planImport(records, emptyExisting);
  assert.equal(first.creates.length, records.length);
  assert.equal(first.skips.length, 0);
  assert.equal(first.conflicts.length, 0);

  // Simulate a previous import that created 3 drafts plus published 1 of them.
  const partialIndex = buildExistingIndex([
    { _id: `drafts.${records[0]!.publishedId}`, slug: records[0]!.result.slug },
    { _id: `drafts.${records[1]!.publishedId}`, slug: records[1]!.result.slug },
    { _id: records[2]!.publishedId, slug: records[2]!.result.slug },
  ]);
  const second = planImport(records, partialIndex);
  assert.equal(second.creates.length, records.length - 3);
  assert.equal(second.skips.length, 3);
  assert.equal(second.conflicts.length, 0);

  // A third pass after everything exists creates nothing.
  const fullIndex = buildExistingIndex(records.map((record) => ({ _id: record.draftId, slug: record.result.slug })));
  const third = planImport(records, fullIndex);
  assert.equal(third.creates.length, 0);
  assert.equal(third.skips.length, records.length);

  // Conflicting slugs and malformed lines are reported.
  const conflictIndex = buildExistingIndex([{ _id: 'some-other-result', slug: records[0]!.result.slug }]);
  const conflict = planImport(records, conflictIndex);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(conflict.conflicts[0]!.id, records[0]!.publishedId);
  assert.equal(planImport(records, emptyExisting).creates.length, records.length);

  const broken = parseApprovedNdjson(
    `${JSON.stringify({ ...records[0]!.result, slug: 'INVALID SLUG' })}\nnot-json\n${JSON.stringify(records[0]!.result)}\n${ndjson.split('\n')[0]}\n`,
  );
  assert.ok(broken.errors.length >= 3, broken.errors.join('; '));
});

test('inventory importer reads local CDX/HTML without network and round-trips CSV', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lanier-inventory-'));
  const cdx = [
    ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'],
    ['20260819210335', 'http://www.lanierspeechanddebate.org/', '200', 'text/html', 'abc'],
    ['20260819210335', 'http://www.lanierspeechanddebate.org/files/main_style.css?1763433156', '200', 'text/css', 'def'],
  ];
  writeFileSync(join(dir, 'cdx.json'), JSON.stringify(cdx));
  const rows = discoverLocalSources(dir, []);
  assert.ok(rows.length >= 2);
  assert.ok(rows.every((row) => row.sourceId.startsWith('S')));
  assert.ok(rows.some((row) => row.kind === 'asset'));
  const csvPath = join(dir, 'sources.csv');
  writeSourcesCsv(rows, csvPath);
  const reread = readSourcesCsv(csvPath);
  assert.equal(reread.length, rows.length);
  // Discovery is idempotent when existing rows are passed back in.
  const again = discoverLocalSources(dir, rows);
  assert.equal(again.length, rows.length);
});
