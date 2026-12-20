import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { load } from 'cheerio';
import { isRealCalendarDate, normalizeTitleForMatch, validatePublicResults, type EventGroup, type TournamentResult } from '@lanier/shared/results';
import { ROOT } from './env';
import { canonicalizeLegacyUrl, readWeeblyPosts } from './extract-results';
import { OBSERVED_LEGACY_PATHS } from './prepare-redirects';

interface PublishedPost {
  title: string;
  date: string;
  source: string;
  body: string;
}

interface PostIdentity {
  slug: string;
  title: string;
  date: string;
  tournament?: { title: string; teamAwards?: { label: string; placement: string }[] };
}

interface NamedRow {
  entrant: string;
  outcome: string;
}

interface PublishedGroup {
  event: string;
  division: string | null;
  rows: NamedRow[];
}

const HOST = 'http://www.lanierspeechanddebate.org';
const REPLAY = 'https://web.archive.org/web/20260819210335/';
const BLOG = '/latest-lanier-speech--debate-news';
const AWARD = /^(.+?)\s*[–—-]\s*(\d{1,2}(?:st|nd|rd|th)(?:\s+place)?|(?:co[- ]?)?champions?|runner[- ]ups?|(?:(?:double|triple)\s+)?(?:semi|quarter|octa)?finalists?|(?:double|triple)\s+octas?|top (?:pf |ld )?speakers?|honorable mentions?|superior|excellent)\s*(?:\([^)]*\))?[.!* ]*$/iu;
const JOINED_RANK = /[-–—]\s*\d{1,2}(?:st|nd|rd|th)(?:\s+place)?(?=\s+\p{L}+)/giu;
const EVENT_HEADING = new RegExp("^(?:(?:6th|7th|8th) grade |(?:novice|varsity|champ(?:ionship)?|junior|senior|open|domestic|foreign|advanced|international|beginner|middle school|ms|hs)[ .:-]+)*(?:public forum(?: debate)?|pf(?: debate)?|lincoln[ -]douglas(?: debate)?|ld|congress(?:ional debate)?|world schools(?: debate)?|extemp(?:oraneous)?(?: speaking)?(?:[ .-]*(?:domestic|foreign|us|international))?|impromptu(?: speaking)?|original (?:oratory|spoken word poetry|duet acting|poetry(?:\\/poetry)?)|oration|oratory|informative(?: speaking|\\/oratory)?|info|declamation|drama(?:tic)?(?: interp(?:retation)?)?|humor(?:ous)?(?: interp(?:retation)?)?|duet(?: acting| improv(?:isation)?)|duo(?: acting| interp(?:retation)?)|storytelling|poetry|prose|program(?: of)? oral interp(?:retation)?|poi|lip[ -]sync|readers['’]?\\s*theat(?:re|er)|solo improv(?:isation)?|policy(?: debate)?|cx|big questions(?: debate)?|(?:public forum(?: debate)?|pf|ld|lincoln[ -]douglas(?: debate)?|congress(?:ional debate)?) (?:top )?speakers?(?: awards?)?|speaker awards?|pf top speakers|ld top speakers|congress top speakers|mime|pantomime|debate|interpretation)$", 'iu');
const ADDITIONAL_EVENT = new RegExp("^(?:(?:novice|senior|junior|varsity|champ|sr\\.)\\s+)?(?:tv commerc(?:ial|al)|television commercial|vocal solo|vocals|soapbox speaking|oral reading|oral interpretation|modern oratory|top (?:pf|ld) speakers|informational speaking)(?:\\s*[-–]\\s*[678]th grade)?$", 'iu');

function isEntrantLabel(value: string): boolean {
  return value.length <= 160
    && /\p{L}{2}/u.test(value)
    && /^[\p{L}\p{M}\s.,'’&()-]+$/u.test(value)
    && !/^(?:lanier|team|school|placement|overall|congratulations|sweepstakes|round)\b/iu.test(value);
}

function parseRows(line: string): NamedRow[] | null {
  const parse = (item: string) => {
    const award = AWARD.exec(item.trim());
    const entrant = award?.[1]?.trim();
    if (!entrant || !isEntrantLabel(entrant)) return null;
    const outcome = award![2]!.replace(/\s+place$/iu, '').replace(/\bOctas$/iu, 'octafinalists');
    return { entrant, outcome };
  };
  if (!AWARD.test(line)) return null;
  const single = parse(line);
  if (single) return [single];

  // Search indexes sometimes join consecutive rows onto one line.
  const ends = [...line.matchAll(JOINED_RANK)].map((match) => match.index + match[0].length);
  const rows = [...ends, line.length].map((end, index) => parse(line.slice(ends[index - 1] ?? 0, end)));
  return rows.every((row) => row !== null) ? rows : [];
}

export function parsePublishedGroups(body: string): PublishedGroup[] {
  const result: PublishedGroup[] = [];
  let current: PublishedGroup | undefined;
  let swing: string | undefined;
  for (const raw of body.split(/\r?\n/u)) {
    const line = raw.normalize('NFC').replace(/[\u200B\uFEFF]/gu, '').trim()
      .replace(/^\*+\s*|\s*\*+$/gu, '').replace(/:$/u, '').replace(/\s+/gu, ' ');
    if (!line || /^(?:Image:|File Size:|Download File)/iu.test(line)) continue;

    const rows = parseRows(line);
    if (rows) {
      current?.rows.push(...rows);
      continue;
    }
    if (/^(TOMPKINS|CLEAR LAKE|MEMORIAL|SPRING WOODS)$/iu.test(line)) {
      swing = line[0]! + line.slice(1).toLowerCase();
      current = undefined;
      continue;
    }
    const location = line.match(/^(Spring Woods|Memorial)\s+(.+)$/iu);
    const level = line.match(/\s*[-–—]\s*([678]th Grade)$/iu);
    const fullHeading = location?.[2] ?? line.replace(/\s*[-–—]\s*([678]th Grade)$/iu, '');
    const suffix = /^(.*?)\s*[:–—(-]\s*(Novice|Varsity|Championship|Open)\)?$/iu.exec(fullHeading);
    const heading = suffix?.[1] ?? fullHeading;
    if (!EVENT_HEADING.test(heading) && !ADDITIONAL_EVENT.test(heading)) continue;

    const prefix = heading.match(/^(Novice|Varsity|Championship|Champ|Junior|Senior|Sr\.|Open|Dom(?:estic)?\.?|Foreign|Advanced|International|Middle School|[678]th Grade)\s+(.+)$/iu);
    const division = [location?.[1] ?? swing, prefix?.[1] ?? suffix?.[2], level?.[1]].filter(Boolean).join(' · ') || null;
    const event = (prefix?.[2] ?? heading).replace(/TV Commercal/iu, 'TV Commercial');
    current = { event, division, rows: [] };
    result.push(current);
  }
  return result.filter((group) => group.rows.length);
}

function groupKey(group: Pick<PublishedGroup, 'event' | 'division'>) {
  return [group.event, group.division ?? ''].map(normalizeTitleForMatch).join('|');
}

function outcomeKey(outcome: string) {
  return outcome.toLowerCase().trim().replace(/\s+place$/u, '');
}

function alignGroup(group: EventGroup, source: PublishedGroup) {
  if (groupKey(group) !== groupKey(source) || group.placements.length > source.rows.length) return null;
  const available = source.rows.map(({ outcome, entrant }) => ({ outcome, entrantDisplay: entrant, note: null as string | null }));
  let start = 0;
  for (const old of group.placements) {
    const matches = available.flatMap((row, index) => index >= start
      && outcomeKey(row.outcome) === outcomeKey(old.outcome)
      && (!old.entrantDisplay || old.entrantDisplay === row.entrantDisplay) ? [index] : []);
    const next = matches[0];
    if (next === undefined || (old.note && matches.length > 1)) return null;
    available[next] = { ...available[next]!, outcome: old.outcome, note: old.note };
    start = next + 1;
  }
  return available;
}

function identityKey(title: string, date: string) {
  return `${date}:${normalizeTitleForMatch(title)}`;
}

interface RestoreEntry {
  slug: string;
  source: string[];
  namesAdded: number;
  rowsAdded: number;
  groupsNeedingReview: number;
}

export function restoreEntrants(records: TournamentResult[], identities: PostIdentity[], posts: PublishedPost[]) {
  const byIdentity = new Map<string, PublishedPost[]>();
  const mapped = new Set(identities.map(({ title, date }) => identityKey(title, date)));
  for (const post of posts) {
    if (!isRealCalendarDate(post.date) || !post.title.trim() || !canonicalizeLegacyUrl(post.source)) continue;
    const key = identityKey(post.title, post.date);
    const copies = byIdentity.get(key) ?? [];
    copies.push(post);
    byIdentity.set(key, copies);
  }

  const bySlug = new Map(identities.map((identity) => [identity.slug, identity]));
  const knownSlugs = new Set(records.map(({ slug }) => slug));
  const report: RestoreEntry[] = [];
  const newTournaments: string[] = [];
  const results = records.map((record) => {
    const identity = bySlug.get(record.slug);
    if (!identity) return record;
    const copies = byIdentity.get(identityKey(identity.title, identity.date)) ?? [];
    const parsed = copies.map((post) => parsePublishedGroups(post.body));
    const entry = { slug: record.slug, source: [...new Set(copies.map(({ source }) => source))], namesAdded: 0, rowsAdded: 0, groupsNeedingReview: 0 };
    const eventGroups = record.eventGroups.map((group) => {
      const candidates = parsed.flatMap((groups) => groups.map((source) => alignGroup(group, source))).filter((rows) => rows !== null);
      const unique = new Map(candidates.map((rows) => [JSON.stringify(rows.map(({ entrantDisplay, outcome }) => [entrantDisplay, outcomeKey(outcome)])), rows]));
      // Exclude conflicting captures or repeated groups with different entrants.
      if (unique.size !== 1) {
        if (group.placements.some(({ entrantDisplay }) => !entrantDisplay)) entry.groupsNeedingReview += 1;
        return group;
      }
      const placements = [...unique.values()][0]!;
      entry.rowsAdded += placements.length - group.placements.length;
      entry.namesAdded += placements.length - group.placements.filter(({ entrantDisplay }) => entrantDisplay).length;
      return { ...group, placements };
    });
    report.push(entry);
    return { ...record, eventGroups };
  });
  for (const identity of identities) {
    if (!identity.tournament || knownSlugs.has(identity.slug)) continue;
    const copies = byIdentity.get(identityKey(identity.title, identity.date)) ?? [];
    const grouped = copies.map((post) => ({ post, groups: parsePublishedGroups(post.body) }));
    const unique = new Map(grouped.filter(({ groups }) => groups.length).map((item) => [JSON.stringify(item.groups), item]));
    if (unique.size !== 1) continue;
    const { post, groups } = [...unique.values()][0]!;
    const eventGroups = groups.map(({ event, division, rows }) => ({
      event, division, note: null,
      placements: rows.map(({ outcome, entrant }) => ({ outcome, entrantDisplay: entrant, note: null })),
    }));
    results.push({
      id: `history-${identity.slug}`, slug: identity.slug, title: identity.tournament.title,
      archiveYear: Number(identity.date.slice(0, 4)), datePrecision: 'year',
      startDate: null, endDate: null, eventMonth: null, postedOn: identity.date,
      location: null, summary: '', origin: 'archive', completeness: 'partial',
      teamAwards: (identity.tournament.teamAwards ?? []).map((award) => ({ ...award, note: null })),
      eventGroups, sources: [{ label: 'Original Lanier team archive', url: post.source }],
    });
    newTournaments.push(identity.slug);
    knownSlugs.add(identity.slug);
  }
  const discoveries = [...byIdentity].flatMap(([key, copies]) => {
    if (mapped.has(key)) return [];
    const post = copies[0]!;
    const rows = parsePublishedGroups(post.body).reduce((n, group) => n + group.rows.length, 0);
    return rows > 0 ? [{ title: post.title, date: post.date, source: post.source, rows }] : [];
  });
  return { results, report, discoveries, newTournaments };
}

function readSavedPages(directory: string): PublishedPost[] {
  return readdirSync(directory).filter((name) => /\.html?$/iu.test(name)).flatMap((file) => {
    const snapshot = readFileSync(join(directory, file), 'utf8');
    const source = REPLAY + HOST;
    return readWeeblyPosts(snapshot, file).posts.flatMap((post) => {
      const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(post.postedText);
      if (!date) return [];
      return [{
        title: post.title,
        date: `${date[3]}-${date[1]!.padStart(2, '0')}-${date[2]!.padStart(2, '0')}`,
        source: post.href ? new URL(post.href, post.href.startsWith('/web/') ? source : HOST).href : source,
        body: post.lines.join('\n'),
      }];
    });
  });
}

async function cacheWayback(directory: string): Promise<void> {
  mkdirSync(directory, { recursive: true });
  const paths = new Set([...OBSERVED_LEGACY_PATHS].filter((path) => path === '/' || path.startsWith(BLOG)));
  for (const path of paths) {
    const file = join(directory, `${encodeURIComponent(path)}.html`);
    try {
      if (!existsSync(file)) {
        const response = await fetch(REPLAY + HOST + path, { signal: AbortSignal.timeout(12_000) });
        if (response.status === 429 || response.status === 503) {
          console.warn(`Wayback paused at HTTP ${response.status}. Continuing with saved sources.`);
          break;
        }
        if (!response.ok) continue;
        const html = await response.text();
        if (/Temporarily Offline/i.test(html)) {
          console.warn('Wayback is temporarily offline. Continuing with saved sources.');
          break;
        }
        if (!readWeeblyPosts(html, file).posts.length) continue;
        writeFileSync(file, html);
        await sleep(650);
      }
      const $ = load(readFileSync(file, 'utf8'));
      $('a[href*="/previous/"], a[href*="/archives/"]').each((_index, node) => {
        const linked = canonicalizeLegacyUrl($(node).attr('href') ?? null);
        if (linked?.startsWith(`${BLOG}/`) && paths.size < 240) paths.add(linked);
      });
    } catch (error) {
      console.warn(`Could not retrieve Wayback pages: ${error instanceof Error ? error.message : String(error)}. Continuing with saved sources.`);
      break;
    }
  }
}

function checkedResults(value: unknown) {
  const validated = validatePublicResults(value);
  if (!validated.ok) throw new Error(JSON.stringify(validated.errors.slice(0, 10)));
  return validated.results;
}

function writeLedger(records: TournamentResult[], identities: PostIdentity[]) {
  const indexed = new Set(identities.map(({ slug }) => slug));
  const columns = 'slug,source,report_posted_on,recovery_method,event_groups,placement_rows,named_entries';
  const lines = [...records].sort((a, b) => a.slug.localeCompare(b.slug)).map((record) => {
    const source = record.sources[0]?.url ?? '';
    const rows = record.eventGroups.flatMap(({ placements }) => placements);
    const method = record.origin === 'coach' ? 'supplied-report' : indexed.has(record.slug) ? 'published-team-archive' : 'organizer-or-team-honors';
    const values = [record.slug, source, record.postedOn ?? '', method, record.eventGroups.length, rows.length, rows.filter((row) => row.entrantDisplay).length];
    return values.map((value) => `"${String(value).replace(/"/gu, '""')}"`).join(',');
  });
  writeFileSync(resolve(ROOT, 'migration/inventory/recovered.csv'), [columns, ...lines].join('\n') + '\n');
}

async function main(args: string[]) {
  const option = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const work = resolve(ROOT, '.recovery-work');
  const recordPath = resolve(ROOT, 'migration/approved/results.ndjson');
  const indexed = resolve(option('--input') ?? join(work, 'indexed-posts.json'));
  const directory = resolve(option('--html') ?? join(work, 'wayback-pages'));
  if (args.includes('--wayback')) await cacheWayback(directory);

  const posts: PublishedPost[] = [
    ...(existsSync(indexed) ? JSON.parse(readFileSync(indexed, 'utf8')) as PublishedPost[] : []),
    ...(existsSync(directory) ? readSavedPages(directory) : []),
  ];
  if (posts.length === 0) throw new Error('Provide --input <indexed-posts.json>, --html <saved-html-directory>, or --wayback.');
  const identities = JSON.parse(readFileSync(resolve(ROOT, 'migration/inventory/post-map.json'), 'utf8')) as PostIdentity[];
  const records = checkedResults(readFileSync(recordPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
  const { results, report, discoveries, newTournaments } = restoreEntrants(records, identities, posts);
  const checked = checkedResults(results);
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'restoration-report.json'), JSON.stringify({ report, discoveries, newTournaments }, null, 2) + '\n');

  const namesAdded = report.reduce((total, row) => total + row.namesAdded, 0);
  const rowsAdded = report.reduce((total, row) => total + row.rowsAdded, 0);
  console.log(`Read ${posts.length} source posts. ${namesAdded} entrant labels, ${rowsAdded} additional rows, ${newTournaments.length} new tournaments, ${discoveries.length} unmapped result posts for review.`);
  console.log('Report: .recovery-work/restoration-report.json');
  if (args.includes('--apply')) {
    if (namesAdded || rowsAdded || newTournaments.length) {
      const tmp = `${recordPath}.${process.pid}.tmp`;
      writeFileSync(tmp, checked.map((row) => JSON.stringify(row)).join('\n') + '\n');
      renameSync(tmp, recordPath);
      console.log(`Updated ${basename(recordPath)}`);
    }
    writeLedger(checked, identities);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
