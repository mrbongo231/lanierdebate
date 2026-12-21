import { isRealCalendarDate } from '@lanier/shared/results';

/**
 * Pure layout parser for tournament result PDFs.
 * Input is positioned text fragments per page (viewport coordinates, y down from page top).
 * It never publishes anything; output is a review candidate with issues and counts.
 */

export interface PositionedFragment {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bold?: boolean;
  italic?: boolean;
}

export interface PdfPageFragments {
  width: number;
  height: number;
  items: PositionedFragment[];
}

export interface CandidatePlacement {
  outcome: string;
  /** Entrant label exactly as printed, kept in browser memory for coach review. */
  sourceEntrantLabel: string | null;
  /** Approved public display name. Null until the coach approves one. */
  entrantDisplay: string | null;
  note: string | null;
}

export interface CandidateGroup {
  event: string;
  division: string | null;
  note: string | null;
  placements: CandidatePlacement[];
}

export interface CandidateAward {
  label: string;
  placement: string | null;
  note: string | null;
}

export interface ParsedCandidate {
  title: string;
  datePrecision: 'exact' | 'unknown';
  startDate: string | null;
  endDate: string | null;
  eventMonth: null;
  archiveYear: number | null;
  teamAwards: CandidateAward[];
  eventGroups: CandidateGroup[];
  multipleTournaments: boolean;
}

export type IssueSeverity = 'error' | 'warning';

export interface ParseIssue {
  id: string;
  severity: IssueSeverity;
  type: string;
  message: string;
  page: number | null;
  event: string | null;
  text: string | null;
}

export interface ParseCounts {
  pages: number;
  teamAwards: number;
  groups: number;
  placements: number;
  unmatchedLines: number;
  issues: number;
}

export interface ParseResult {
  candidate: ParsedCandidate;
  issues: ParseIssue[];
  counts: ParseCounts;
}

interface Line {
  text: string;
  x: number;
  xEnd: number;
  y: number;
  bold: boolean;
  italic: boolean;
}

type RawIssue = Omit<ParseIssue, 'id'>;

const ROUND_OUTCOMES: Record<string, string> = {
  champion: 'Champion',
  champions: 'Champions',
  'co-champion': 'Co-champion',
  'co-champions': 'Co-champions',
  finalist: 'Finalist',
  finalists: 'Finalists',
  semifinalist: 'Semifinalist',
  semifinalists: 'Semifinalists',
  quarterfinalist: 'Quarterfinalist',
  quarterfinalists: 'Quarterfinalists',
  octafinalist: 'Octafinalist',
  octafinalists: 'Octafinalists',
  'double octafinalist': 'Double Octafinalist',
  'double octafinalists': 'Double Octafinalists',
  'triple octafinalist': 'Triple Octafinalist',
  'triple octafinalists': 'Triple Octafinalists',
  'runner-up': 'Runner-up',
  'runner-ups': 'Runner-ups',
  'runners-up': 'Runners-up',
  alternate: 'Alternate',
  alternates: 'Alternates',
  'honorable mention': 'Honorable Mention',
  'honorable mentions': 'Honorable Mentions',
};

const ORDINAL_OUTCOME = /^\d{1,2}(?:st|nd|rd|th)(?:\s+place)?$/iu;
const ORDINAL_PLACE = /^\d{1,2}(?:st|nd|rd|th)\s+alternates?$/iu;
const RECORD_OUTCOME = /^\d+-\d+$/u;
const DIVISION_SUFFIX = /\s[-–—]\s(Novice|Junior Varsity|JV|Varsity|Championship|Open|Middle School)\s*$/iu;

const SMALL_WORDS = new Set(['a', 'an', 'and', 'at', 'de', 'del', 'for', 'in', 'of', 'on', 'the', 'to', 'via', 'vs']);

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function isAllCaps(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/gu, '');
  return letters.length > 0 && letters === letters.toUpperCase();
}

export function toTitleCase(text: string): string {
  const words = text
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean);
  return words
    .map((word, index) => {
      if (index > 0 && SMALL_WORDS.has(word)) return word;
      return word
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
        .join('-');
    })
    .join(' ');
}

function normalizeSpaces(value: string): string {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function parseHeaderDate(text: string): { date: string; month: number; day: number; year: number } | null {
  const value = normalizeSpaces(text);
  const iso = value.match(/\b(\d{4})-(\d{2})-(\d{2})\b/u);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    if (isRealCalendarDate(candidate)) {
      return { date: candidate, month: Number(iso[2]), day: Number(iso[3]), year: Number(iso[1]) };
    }
    return null;
  }
  const named = value.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/u);
  if (named) {
    const month = MONTHS[named[1]!.toLowerCase()];
    if (!month) return null;
    const day = Number(named[2]);
    const year = Number(named[3]);
    const candidate = `${year}-${pad2(month)}-${pad2(day)}`;
    if (!isRealCalendarDate(candidate)) return null;
    return { date: candidate, month, day, year };
  }
  return null;
}

function splitTitleAndDate(rawLine: string): { title: string; date: string | null; hadDateText: boolean } {
  const text = normalizeSpaces(rawLine);
  const isoSuffix = /\s*(?:[-–—|]|,)\s*(\d{4}-\d{2}-\d{2})\s*$/u.exec(text) ?? /^(\d{4}-\d{2}-\d{2})$/u.exec(text);
  const dateSuffix =
    /\s*(?:[-–—|]|,)\s*((?:[A-Za-z]{3,9})\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\s*$/u.exec(text) ??
    /^((?:[A-Za-z]{3,9})\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})$/u.exec(text);

  for (const match of [dateSuffix, isoSuffix]) {
    if (!match) continue;
    const parsed = parseHeaderDate(match[1]!);
    if (parsed) {
      const titleRaw = text.slice(0, match.index).replace(/[\s\-–—|,]+$/u, '').trim();
      return { title: formatTitle(titleRaw), date: parsed.date, hadDateText: true };
    }
    const before = text.slice(0, match.index).replace(/[\s\-–—|,]+$/u, '').trim();
    return { title: formatTitle(before), date: null, hadDateText: true };
  }
  return { title: formatTitle(text), date: null, hadDateText: false };
}

function formatTitle(raw: string): string {
  const cleaned = normalizeSpaces(raw);
  if (!cleaned) return '';
  return isAllCaps(cleaned) ? toTitleCase(cleaned) : cleaned;
}

function cleanDecoration(text: string): string {
  return normalizeSpaces(text.replace(/[*#_~]+/gu, ' ').replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/gu, ' '));
}

function parseAwardLine(rawLine: string): CandidateAward | null {
  const cleaned = cleanDecoration(rawLine);
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  const cue = /\b(PLACE|OVERALL|SWEEPSTAKES|AWARD|EXCELLENCE|HONORS?)\b/u.test(upper);
  if (!cue) return null;
  const ordinalMatch = /\b(\d{1,2})(ST|ND|RD|TH)\b/u.exec(upper);
  if (ordinalMatch) {
    const placement = `${ordinalMatch[1]}${ordinalMatch[2]!.toLowerCase()}`;
    const words = cleaned.split(/\s+/u);
    const ordinalIndex = words.findIndex((word) => /^\d{1,2}(?:st|nd|rd|th)$/iu.test(word.replace(/[^0-9A-Za-z]/gu, '')));
    const withoutOrdinal = words.filter((_, index) => index !== ordinalIndex);
    const filtered = withoutOrdinal.filter((word) => !/^(place|places|award|awards)$/iu.test(word.replace(/[^A-Za-z]/gu, '')));
    let labelRaw = filtered.join(' ').trim();
    if (!labelRaw) labelRaw = words.slice(0, Math.max(ordinalIndex, 0)).join(' ').trim();
    if (!labelRaw) labelRaw = 'Overall';
    const label = isAllCaps(labelRaw) ? toTitleCase(labelRaw) : labelRaw;
    return { label, placement, note: null };
  }
  const label = isAllCaps(cleaned) ? toTitleCase(cleaned) : cleaned;
  return { label, placement: null, note: null };
}

function normalizeOutcome(raw: string): string | null {
  const value = normalizeSpaces(raw).replace(/\.$/u, '');
  if (ORDINAL_OUTCOME.test(value)) {
    return value.replace(/^(\d{1,2})(ST|ND|RD|TH)/iu, (_m, digits: string, suffix: string) => `${digits}${suffix.toLowerCase()}`);
  }
  if (ORDINAL_PLACE.test(value)) {
    return value.replace(/^(\d{1,2})(ST|ND|RD|TH)/iu, (_m, digits: string, suffix: string) => `${digits}${suffix.toLowerCase()}`);
  }
  const round = ROUND_OUTCOMES[value.toLowerCase()];
  return round ?? null;
}

type SuffixMatch =
  | { kind: 'outcome'; name: string; outcome: string }
  | { kind: 'record'; name: string; outcome: string }
  | { kind: 'none' };

function splitPlacementSuffix(text: string): SuffixMatch {
  const positions: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '-' || ch === '–' || ch === '—') positions.push(i);
  }
  for (let p = positions.length - 1; p >= 0; p -= 1) {
    const index = positions[p]!;
    const left = text.slice(0, index).trim();
    const right = text.slice(index + 1).trim();
    if (!left || !right) continue;
    if (RECORD_OUTCOME.test(right)) {
      return { kind: 'record', name: left, outcome: right };
    }
    const outcome = normalizeOutcome(right);
    if (outcome) {
      return { kind: 'outcome', name: left, outcome };
    }
  }
  return { kind: 'none' };
}

function isLikelyContinuation(text: string): boolean {
  return /[,&]\s*$/u.test(text) || /\b(?:and|of|the|de|del|la|van|von|y)$/iu.test(text);
}

/**
 * Some reports put an italic note under an event heading, such as
 * "Close out at QF’s - placement based on seeding". It is part of the
 * event, not a new event heading or a placement row.
 */
function isSubsectionLine(line: Line, suffix: SuffixMatch): boolean {
  if (suffix.kind !== 'none') return false;
  if (/,|&/u.test(line.text)) return false;
  const cue = /\bseeding\b|\bclose[\s-]?out\b|\bnon-advancing\b|\bplaces? based on\b|\bdue to\b/iu;
  return cue.test(line.text) || line.italic;
}

const EVENT_HEADING_CUE =
  /debate|speaking|interpretation|oratory|poetry|prose|storytelling|congress|acting|theatre|theater|improvisation|commercial|readers|declamation|dramatic|humorous|duo|solo|vocal|lip[\s-]?sync|program of oral|original|informative|extemporaneous|impromptu/iu;

/** A subsection like "Non-Advancing Quarterfinalists Due To Seeding" gives its rows an outcome. */
function defaultOutcomeForSubsection(text: string): string | null {
  const lower = text.toLowerCase();
  const cues: Array<[RegExp, string]> = [
    [/triple octafinalist/u, 'Triple Octafinalist'],
    [/double octafinalist/u, 'Double Octafinalist'],
    [/octafinalist/u, 'Octafinalist'],
    [/quarterfinalist/u, 'Quarterfinalist'],
    [/semifinalist/u, 'Semifinalist'],
    [/finalist/u, 'Finalist'],
    [/champion/u, 'Champion'],
    [/runner-up|runner up/u, 'Runner-up'],
    [/alternate/u, 'Alternate'],
    [/honorable mention/u, 'Honorable Mention'],
  ];
  for (const [pattern, outcome] of cues) {
    if (pattern.test(lower)) return outcome;
  }
  return null;
}

/** Coalesce positioned fragments into baseline-ordered lines. */
export function coalesceLines(items: PositionedFragment[]): Line[] {
  const usable = items
    .filter((item) => typeof item.str === 'string' && item.str.trim().length > 0)
    .map((item) => ({ ...item, str: item.str.replace(/\s+/gu, ' ') }))
          .sort((a, b) => a.y - b.y || a.x - b.x);
  if (!usable.length) return [];


  const baselineGroups: PositionedFragment[][] = [];
  for (const item of usable) {
    const last = baselineGroups[baselineGroups.length - 1];
    if (last && Math.abs(item.y - last[0]!.y) <= 2.5) {
      last.push(item);
    } else {
      baselineGroups.push([item]);
    }
  }

  const lines: Line[] = [];
  for (const group of baselineGroups) {
    group.sort((a, b) => a.x - b.x);
    // Split a baseline into segments when items are separated by a wide gap
    // (for example, two independent result columns on the same row).
    const segments: PositionedFragment[][] = [];
    let current: PositionedFragment[] = [];
    let currentEnd = -Infinity;
    for (const item of group) {
      const gap = item.x - currentEnd;
      const splitThreshold = Math.max(24, (item.height || 10) * 2.5);
      if (current.length > 0 && gap > splitThreshold) {
        segments.push(current);
        current = [];
      }
      current.push(item);
      currentEnd = item.x + Math.max(item.width, 0);
    }
    if (current.length > 0) segments.push(current);

    for (const segment of segments) {
      let text = '';
      let lastEnd: number | null = null;
      let firstX: number | null = null;
      let boldCount = 0;
      let italicCount = 0;
      for (const item of segment) {
        const value = item.str;
        if (firstX === null) firstX = item.x;
        if (lastEnd !== null) {
          const gap = item.x - lastEnd;
          const joinThreshold = Math.max(1, (item.height || 10) * 0.18);
          if (gap > joinThreshold && !/\s$/u.test(text) && !/^\s/u.test(value)) text += ' ';
        }
        text += value;
        lastEnd = item.x + Math.max(item.width, 0);
        if (item.bold) boldCount += 1;
        if (item.italic) italicCount += 1;
      }
      const trimmedText = normalizeSpaces(text);
      if (!trimmedText) continue;
      lines.push({
        text: trimmedText,
        x: firstX ?? 0,
        xEnd: lastEnd ?? firstX ?? 0,
        y: segment[0]!.y,
        bold: boldCount * 2 > segment.length,
        italic: italicCount * 2 > segment.length,
      });
    }
  }
  return lines;
}

function isCenteredLine(line: Line, pageWidth: number): boolean {
  const center = (line.x + line.xEnd) / 2;
  const tolerance = Math.max(18, pageWidth * 0.04);
  return Math.abs(center - pageWidth / 2) <= tolerance;
}

function clusterStarts(lines: Line[], tolerance: number): Line[][] {
  const sorted = [...lines].sort((a, b) => a.x - b.x || a.y - b.y);
  const clusters: { start: number; lines: Line[] }[] = [];
  for (const line of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && line.x - last.start <= tolerance) {
      last.lines.push(line);
    } else {
      clusters.push({ start: line.x, lines: [line] });
    }
  }
  return clusters.map((cluster) => cluster.lines);
}

interface LaneState {
  currentGroup: CandidateGroup | null;
  pending: { lines: string[]; page: number; bold: boolean } | null;
  subsection: { text: string; defaultOutcome: string | null } | null;
}

export function parseTournamentPdf(pages: PdfPageFragments[]): ParseResult {
  const issues: RawIssue[] = [];
  const eventGroups: CandidateGroup[] = [];
  const teamAwards: CandidateAward[] = [];
  const titles: string[] = [];
  let title = '';
  let startDate: string | null = null;
  let sawDateText = false;
  let dateInvalid = false;
  let unmatchedLines = 0;
  let sawBody = false;
  const laneStates = new Map<number, LaneState>();
  let previousLaneCount: number | null = null;
  let carriedPending: Map<number, { lines: string[]; page: number; bold: boolean }> = new Map();

  const addIssue = (issue: RawIssue) => {
    issues.push(issue);
  };
  const openGroup = (state: LaneState, headingText: string): CandidateGroup => {
    let event = normalizeSpaces(headingText);
    let division: string | null = null;
    const divisionMatch = DIVISION_SUFFIX.exec(event);
    if (divisionMatch) {
      division = divisionMatch[1]!.replace(/\bJV\b/iu, 'JV');
      event = event.slice(0, divisionMatch.index).trim();
    }
    const group: CandidateGroup = { event: event || 'Unidentified event', division, note: null, placements: [] };
    eventGroups.push(group);
    state.currentGroup = group;
    state.subsection = null;
    return group;
  };

  pages.forEach((page, pageIndex) => {
    const pageNumber = pageIndex + 1;
    const allLines = coalesceLines(page.items);
    if (!allLines.length) return;

    // Header: consecutive centered lines from the top of the page.
    const headerLines: Line[] = [];
    let bodyStart = 0;
    for (let i = 0; i < allLines.length; i += 1) {
      const line = allLines[i]!;
      if (isCenteredLine(line, page.width)) {
        headerLines.push(line);
        bodyStart = i + 1;
      } else {
        break;
      }
    }

    if (headerLines.length > 0) {
      const first = headerLines[0]!;
      const split = splitTitleAndDate(first.text);
      if (split.title) {
        titles.push(split.title);
        if (!title) title = split.title;
      }
      if (split.date) {
        startDate = startDate ?? split.date;
      } else if (split.hadDateText) {
        dateInvalid = true;
        addIssue({
          severity: 'warning',
          type: 'invalid-date',
          message: 'The date in the report header is not a valid calendar date. Enter the correct date or mark it unknown.',
          page: pageNumber,
          event: null,
          text: first.text,
        });
      }
      for (const headerLine of headerLines.slice(1)) {
        if (!startDate && !dateInvalid) {
          const dateParsed = parseHeaderDate(headerLine.text);
          if (dateParsed && headerLine.text.replace(/\s+/gu, ' ').trim().length <= 32) {
            startDate = dateParsed.date;
            sawDateText = true;
            continue;
          }
        }
        if (parseHeaderDate(headerLine.text) && !split.title) {
          continue;
        }
        const award = parseAwardLine(headerLine.text);
        if (award) {
          if (!teamAwards.some((item) => item.label === award.label && item.placement === award.placement)) {
            teamAwards.push(award);
          }
        } else {
          addIssue({
            severity: 'warning',
            type: 'header-line-unparsed',
            message: 'A centered header line was not recognized as a tournament title, date or award. Check the team awards.',
            page: pageNumber,
            event: null,
            text: headerLine.text,
          });
          unmatchedLines += 1;
        }
      }
    }

    const bodyLines = allLines.slice(bodyStart);
    if (!bodyLines.length) return;
    sawBody = true;

    const tolerance = Math.max(8, page.width * 0.02);
    const clusters = clusterStarts(bodyLines, tolerance);
    if (clusters.length > 2) {
      addIssue({
        severity: 'warning',
        type: 'uncertain-columns',
        message: 'Column boundaries are uncertain on this page. Rows were kept in separate lanes and were not combined across columns.',
        page: pageNumber,
        event: null,
        text: null,
      });
    } else if (clusters.length === 2) {
      const leftMax = Math.max(...clusters[0]!.map((line) => line.x));
      const rightMin = Math.min(...clusters[1]!.map((line) => line.x));
      if (rightMin - leftMax < page.width * 0.15) {
        addIssue({
          severity: 'warning',
          type: 'uncertain-columns',
          message: 'The gap between the two text lanes is small. Check that rows stayed under the correct events.',
          page: pageNumber,
          event: null,
          text: null,
        });
      }
    }

    const lanes = clusters.map((lines) => [...lines].sort((a, b) => a.y - b.y || a.x - b.x));
    if (previousLaneCount !== null && previousLaneCount !== lanes.length) {
      addIssue({
        severity: 'warning',
        type: 'page-layout-changed',
        message: 'The column layout changed between pages. Continued events were not joined across this page break.',
        page: pageNumber,
        event: null,
        text: null,
      });
      carriedPending = new Map();
      laneStates.clear();
      previousLaneCount = lanes.length;
    }

    lanes.forEach((lines, laneIndex) => {
      let state = laneStates.get(laneIndex);
      if (!state) {
        state = { currentGroup: null, pending: null, subsection: null };
        laneStates.set(laneIndex, state);
      }
      const carried = carriedPending.get(laneIndex);
      if (carried) {
        state.pending = carried;
        carriedPending.delete(laneIndex);
      }
      const firstLineOnPage = lines[0];

      lines.forEach((line, lineIndex) => {
        const suffix = splitPlacementSuffix(line.text);
        // A wrapped entry can put its outcome on the next line, for example
        // "Andreas Cousillas & Noel Mascarenhas -" then "Quarterfinalists".
        if (suffix.kind === 'none' && state.pending && state.currentGroup) {
          const standalone = normalizeOutcome(line.text);
          if (standalone) {
            const label = normalizeSpaces(state.pending.lines.join(' ')).replace(/[-–—]+\s*$/u, '').trim();
            const subsection = state.subsection;
            state.pending = null;
            state.currentGroup.placements.push({
              outcome: standalone,
              sourceEntrantLabel: label || null,
              entrantDisplay: null,
              note: subsection?.text ?? null,
            });
            return;
          }
        }
        // An italic subsection line belongs to the current event as a note.
        if (state.currentGroup && isSubsectionLine(line, suffix)) {
          if (state.pending) {
            addIssue({
              severity: 'warning',
              type: 'interrupted-entry',
              message: 'An entry was interrupted before its placement. Check the event and page.',
              page: state.pending.page,
              event: state.currentGroup?.event ?? null,
              text: state.pending.lines.join(' '),
            });
            unmatchedLines += 1;
            state.pending = null;
          }
          if (!state.currentGroup.note) state.currentGroup.note = line.text;
          state.subsection = { text: line.text, defaultOutcome: defaultOutcomeForSubsection(line.text) };
          return;
        }
        if (suffix.kind === 'outcome') {
          if (!state.currentGroup) {
            const implicit = openGroup(state, 'Unidentified event');
            addIssue({
              severity: 'warning',
              type: 'placement-without-event',
              message: 'A placement row appeared without an event heading. It was placed under "Unidentified event" for review.',
              page: pageNumber,
              event: implicit.event,
              text: line.text,
            });
            unmatchedLines += 1;
          }
          const nameParts: string[] = [];
          if (state.pending) {
            nameParts.push(...state.pending.lines);
            state.pending = null;
          }
          if (suffix.name) nameParts.push(suffix.name);
          const label = normalizeSpaces(nameParts.join(' '));
          const activeGroup = state.currentGroup as CandidateGroup | null;
          activeGroup?.placements.push({
            outcome: suffix.outcome,
            sourceEntrantLabel: label || null,
            entrantDisplay: null,
            note: state.subsection?.text ?? null,
          });
          return;
        }
        // Under a subsection such as "Non-Advancing Quarterfinalists Due To Seeding",
        // bare entrant names take that subsection outcome until the next heading.
        if (state.currentGroup && state.subsection?.defaultOutcome) {
          const looksLikeHeading =
            line.bold || (EVENT_HEADING_CUE.test(line.text) && !state.pending && !/,|&/u.test(line.text));
          if (!looksLikeHeading) {
            const parts = state.pending ? [...state.pending.lines, line.text] : [line.text];
            state.pending = null;
            if (/[,&-]\s*$/u.test(line.text) || isLikelyContinuation(line.text)) {
              state.pending = { lines: parts, page: pageNumber, bold: line.bold };
              return;
            }
            const label = normalizeSpaces(parts.join(' ')).replace(/[-–—]+\s*$/u, '').trim();
            state.currentGroup.placements.push({
              outcome: state.subsection.defaultOutcome,
              sourceEntrantLabel: label || null,
              entrantDisplay: null,
              note: state.subsection.text,
            });
            return;
          }
        }
        if (suffix.kind === 'record') {
          addIssue({
            severity: 'warning',
            type: 'record-not-placement',
            message: 'A line ends with a win-loss record. It was kept as an issue, not turned into a placement.',
            page: pageNumber,
            event: state.currentGroup?.event ?? null,
            text: line.text,
          });
          unmatchedLines += 1;
          state.pending = null;
          return;
        }

        // No placement suffix: next heading, or continuation of a wrapped entry.
        if (state.pending) {
          const startsNewPage = firstLineOnPage === line && lineIndex === 0 && state.pending.page < pageNumber;
          const continuation =
            !line.bold && (!startsNewPage || isLikelyContinuation(line.text) || isLikelyContinuation(state.pending.lines[state.pending.lines.length - 1] ?? ''));
          if (continuation) {
            state.pending.lines.push(line.text);
            return;
          }
          addIssue({
            severity: 'warning',
            type: 'interrupted-entry',
            message: 'An entry was interrupted before its placement. Check the event and page.',
            page: state.pending.page,
            event: state.currentGroup?.event ?? null,
            text: state.pending.lines.join(' '),
          });
          unmatchedLines += 1;
          state.pending = null;
        }
        // A line with commas or ampersands and no outcome is the first line of a wrapped entry
        // (for example a multi-person team entry), not a new event heading.
        if (/,|&/u.test(line.text) || isLikelyContinuation(line.text)) {
          state.pending = { lines: [line.text], page: pageNumber, bold: line.bold };
          return;
        }
        openGroup(state, line.text);
      });

      if (state.pending) {
        carriedPending.set(laneIndex, state.pending);
        state.pending = null;
      }
      previousLaneCount = lanes.length;
    });
    previousLaneCount = lanes.length;
  });

  // Any unfinished entry left after the last page.
  for (const [laneIndex, pending] of carriedPending.entries()) {
    const state = laneStates.get(laneIndex);
    addIssue({
      severity: 'warning',
      type: 'unfinished-entry',
      message: 'An entry has no placement in the report. Check it or omit it and mark the result partial.',
      page: pending.page,
      event: state?.currentGroup?.event ?? null,
      text: pending.lines.join(' '),
    });
    unmatchedLines += 1;
  }

  // Document-level checks.
  const uniqueTitles = [...new Set(titles.map((value) => value.toLowerCase()))];
  const multipleTournaments = uniqueTitles.length > 1;
  if (multipleTournaments) {
    addIssue({
      severity: 'error',
      type: 'multiple-tournaments',
      message: 'This file appears to contain more than one tournament. Create a separate report for each tournament before making a draft.',
      page: null,
      event: null,
      text: titles.join(' / '),
    });
  }
  if (!title) {
    addIssue({
      severity: 'error',
      type: 'missing-title',
      message: 'No tournament title was found. Enter the title or use manual entry.',
      page: null,
      event: null,
      text: null,
    });
  }
  if (!startDate && !sawDateText && !dateInvalid) {
    addIssue({
      severity: 'warning',
      type: 'missing-date',
      message: 'No tournament date was found in the report header. Enter the date or mark it unknown.',
      page: null,
      event: null,
      text: null,
    });
  }
  const totalPlacements = eventGroups.reduce((sum, group) => sum + group.placements.length, 0);
  if (!teamAwards.length && totalPlacements === 0) {
    addIssue({
      severity: 'warning',
      type: 'unfamiliar-layout',
      message:
        'This PDF has selectable text, but the layout is not a recognized tournament report. Check the fields or enter the result manually.',
      page: null,
      event: null,
      text: null,
    });
  } else if (!sawBody && !teamAwards.length) {
    addIssue({
      severity: 'warning',
      type: 'unfamiliar-layout',
      message: 'No result rows were found in the report body. Check the fields or enter the result manually.',
      page: null,
      event: null,
      text: null,
    });
  }
  eventGroups.forEach((group) => {
    if (group.placements.length === 0) {
      addIssue({
        severity: 'warning',
        type: 'empty-event-group',
        message: 'An event heading has no placements. Check it, omit it, or mark the result partial.',
        page: null,
        event: group.event,
        text: null,
      });
    }
  });

  const finalIssues: ParseIssue[] = issues.map((issue, index) => ({ ...issue, id: `ISSUE-${index + 1}` }));
  const archiveYear = startDate ? Number(String(startDate).slice(0, 4)) : null;

  return {
    candidate: {
      title,
      datePrecision: startDate ? 'exact' : 'unknown',
      startDate,
      endDate: null,
      eventMonth: null,
      archiveYear,
      teamAwards,
      eventGroups,
      multipleTournaments,
    },
    issues: finalIssues,
    counts: {
      pages: pages.length,
      teamAwards: teamAwards.length,
      groups: eventGroups.length,
      placements: totalPlacements,
      unmatchedLines,
      issues: finalIssues.length,
    },
  };
}

export function hasBlockingIssues(result: ParseResult): boolean {
  return result.issues.some((issue) => issue.severity === 'error');
}
