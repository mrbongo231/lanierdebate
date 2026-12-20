// Generates synthetic tournament report PDFs with fake entrants for tests.
// The layout mirrors the documented two-column Woodlands report format without copying its content.
// Run: node tests/fixtures/reports/make-synthetic.mjs
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE_W = 612;
const PAGE_H = 792;

// Helvetica AFM widths for ASCII 32..126 (per 1000 units).
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

function textWidth(text, size) {
  let total = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    total += code >= 32 && code <= 126 ? HELVETICA[code - 32] : 556;
  }
  return (total * size) / 1000;
}

function escapePdfText(text) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(pages) {
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length; // 1-based object number
  };
  const catalogId = addObject('<< /Type /Catalog /Pages 2 0 R >>');
  const pagesId = addObject('PENDING_PAGES');
  const fontRegular = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBold = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  for (const page of pages) {
    const streamParts = [];
    for (const line of page.lines) {
      const font = line.bold ? '/F2' : '/F1';
      const size = line.size ?? 10;
      const x = line.x;
      const y = PAGE_H - line.yTop;
      streamParts.push(`BT ${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfText(line.text)}) Tj ET`);
    }
    const stream = streamParts.join('\n');
    const contentId = addObject(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(output, 'latin1'));
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(output, 'latin1');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    output += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(output, 'latin1');
}

function centered(text, yTop, size = 11) {
  return { text, yTop, size, x: (PAGE_W - textWidth(text, size)) / 2 };
}

// ---------- Synthetic Woodlands-style report (20 groups, 45 rows) ----------
const leftGroups = [
  ['Congressional Debate', ['Avery Stone - 3rd', 'Blair Okafor - 5th', 'Casey Lin - 8th', 'Devon Marsh - 9th', 'Emery Quinn - Finalist', 'Finley Park - Finalist']],
  ['Lincoln-Douglas Debate', ['Gale Rivera - Octafinalist']],
  ['Lincoln-Douglas Speaker Award', ['Gale Rivera - 3rd']],
  ['Public Forum Debate', ['Harper Singh & Indigo Tate - 2nd', 'Jules Vega & Kai Moreno - Semifinalists', 'Lane Foster & Micah Bell - Quarterfinalists', 'Noor Aziz & Owen Pike - Quarterfinalists']],
  ['Declamation', ['Quinn Alvarez - 7th']],
  ['Dramatic Interpretation', ['Rae Bennett - 1st']],
  ['Duet Acting', ['Sage Coleman & Tatum Diaz - 5th']],
  ['Duet Improvisation', ['Uma Ellis & Vic Farrell - 3rd', 'Wren Grant & Xan Hayes - 6th']],
  ['Duo Interpretation', ['Yale Ibarra & Zane Jensen - 2nd']],
  ['Extemporaneous Speaking', ['Ari Kim - 1st', 'Bo Lawson - 2nd', 'Cy Mercer - 3rd', 'Drew Nolan - 4th', 'Eli Ortiz - 5th', 'Fox Patel - 6th']],
  ['Humorous Interpretation', ['Gia Ramos - 4th', 'Hal Sosa - 6th']],
];
const rightGroups = [
  ['Impromptu Speaking', ['Ivy Turner - 1st']],
  ['Informative Speaking', ['Jax Underwood - 4th', 'Kai Vance - 7th']],
  ['Lip-Sync', ['Lena Ward, Milo Xu &', 'Nina Young - 5th']],
  ['Original Oratory', ['Omar Zane - 1st', 'Pia Abbott - 3rd']],
  ['Original Spoken Word Poetry', ['Quincy Brooks - 2nd', 'Remy Cruz - 5th']],
  ['Poetry', ['Skye Dunn - 1st', 'Tory Egan - 2nd', 'Uma Frost - 4th', 'Vic Gale - 6th']],
  ['Prose', ['Wes Holt - 1st', 'Xia Irwin - 2nd', 'Yuri James - 3rd', 'Zoe Kerr - 5th']],
  ['Storytelling', ['Ada Long - 3rd']],
  ['Readers Theatre', ['Bea Moss, Cal Nash &', 'Dee Owen, Elle Price,', 'Fay Quinn - 2nd', 'Gus Reed, Hana Stone &', 'Ike Tran, June Vale,', 'Kip Ward - 4th']],
];

function columnLines(groups, x, headerLines) {
  const lines = [...headerLines];
  let y = 89;
  for (const [event, rows] of groups) {
    lines.push({ text: event, x, yTop: y, size: 10 });
    y += 13.2;
    for (const row of rows) {
      lines.push({ text: row, x, yTop: y, size: 10 });
      y += 13.2;
    }
  }
  return lines;
}

const woodlandsTitle = 'GRANITE RIDGE MIDDLE SCHOOL FALL CLASSIC - OCTOBER 18, 2025';
const woodlandsAward = '***3rd PLACE OVERALL***';
const woodlandsLines = [
  centered(woodlandsTitle, 46.3, 11),
  centered(woodlandsAward, 60.9, 11),
  ...columnLines(leftGroups, 72, []),
  ...columnLines(rightGroups, 324, []),
];
writeFileSync(resolve(HERE, 'synthetic-woodlands.pdf'), buildPdf([{ lines: woodlandsLines }]));

// ---------- One-column report ----------
const oneColumnLines = [
  centered('RIVERBEND NOVICE CLASSIC - SEPTEMBER 12, 2026', 46.3, 11),
  centered('***1ST PLACE SWEEPSTAKES***', 60.9, 11),
  { text: 'Original Oratory', x: 72, yTop: 89, size: 10 },
  { text: 'Una Park - 1st', x: 72, yTop: 102.2, size: 10 },
  { text: 'Van Reed - Finalist', x: 72, yTop: 115.4, size: 10 },
  { text: 'Public Forum Debate', x: 72, yTop: 141.8, size: 10 },
  { text: 'Wren Cole & Xan Diaz - Semifinalists', x: 72, yTop: 155, size: 10 },
];
writeFileSync(resolve(HERE, 'synthetic-one-column.pdf'), buildPdf([{ lines: oneColumnLines }]));

// ---------- Multipage report with a continued column ----------
const page1Lines = [
  centered('LAKEVIEW MIDDLE SCHOOL INVITATIONAL - FEBRUARY 7, 2026', 46.3, 11),
  centered('***2ND PLACE OVERALL***', 60.9, 11),
  { text: 'Declamation', x: 72, yTop: 89, size: 10 },
  { text: 'Ada Bell - 1st', x: 72, yTop: 102.2, size: 10 },
  { text: 'Bo Chen - 2nd', x: 72, yTop: 115.4, size: 10 },
  { text: 'Poetry', x: 72, yTop: 141.8, size: 10 },
  { text: 'Cy Dunn - 3rd', x: 72, yTop: 155, size: 10 },
  { text: 'Storytelling', x: 324, yTop: 89, size: 10 },
  { text: 'Dee Fox - 1st', x: 324, yTop: 102.2, size: 10 },
  { text: 'Eli Grant - 2nd', x: 324, yTop: 115.4, size: 10 },
];
const page2Lines = [
  { text: 'Impromptu Speaking', x: 72, yTop: 89, size: 10 },
  { text: 'Fay Holt - 1st', x: 72, yTop: 102.2, size: 10 },
  { text: 'Gus Ives - 2nd', x: 72, yTop: 115.4, size: 10 },
  { text: 'Hana Jung &', x: 324, yTop: 89, size: 10 },
  { text: 'Ike King - 3rd', x: 324, yTop: 102.2, size: 10 },
];
writeFileSync(resolve(HERE, 'synthetic-multipage.pdf'), buildPdf([{ lines: page1Lines }, { lines: page2Lines }]));

// ---------- Readable PDF with an unfamiliar layout ----------
const unfamiliarLines = [
  centered('MEETING NOTES - FEBRUARY 2026', 46.3, 11),
  { text: 'The team met after school to plan the season.', x: 72, yTop: 89, size: 10 },
  { text: 'Bring permission forms to the next meeting.', x: 72, yTop: 102.2, size: 10 },
];
writeFileSync(resolve(HERE, 'synthetic-unfamiliar.pdf'), buildPdf([{ lines: unfamiliarLines }]));

// ---------- Scan-like PDF with no text layer ----------
const imageOnlyLines = [];
writeFileSync(resolve(HERE, 'synthetic-scan.pdf'), buildPdf([{ lines: imageOnlyLines }]));

// ---------- Malformed file ----------
writeFileSync(resolve(HERE, 'malformed.pdf'), 'This is not a PDF file.\n');

// ---------- Expected values and privacy sentinels ----------
const countRows = (groups) =>
  groups.reduce((sum, [, rows]) => sum + rows.filter((row) => / - [^-]+$/.test(row)).length, 0);
const leftRows = countRows(leftGroups);
const rightRows = countRows(rightGroups);
const allEntrantLabels = [
  ...leftGroups.flatMap(([, rows]) => rows.map((row) => row.split(' - ')[0])),
  'Lena Ward, Milo Xu & Nina Young',
  ...rightGroups.filter(([event]) => event !== 'Lip-Sync').flatMap(([, rows]) => rows.map((row) => row.split(' - ')[0])),
  'Bea Moss, Cal Nash & Dee Owen, Elle Price, Fay Quinn',
  'Gus Reed, Hana Stone & Ike Tran, June Vale, Kip Ward',
];
const expected = {
  title: 'Granite Ridge Middle School Fall Classic',
  date: '2025-10-18',
  archiveYear: 2025,
  teamAwards: [{ label: 'Overall', placement: '3rd' }],
  counts: {
    pages: 1,
    groups: 20,
    placements: 45,
    teamAwards: 1,
    leftGroups: leftGroups.length,
    leftRows,
    rightGroups: rightGroups.length,
    rightRows,
  },
  groups: [...leftGroups, ...rightGroups].map(([event, rows]) => ({
    event,
    rowCount: rows.filter((row) => / - [^-]+$/.test(row)).length,
  })),
  wrapped: {
    lipSync: 'Lena Ward, Milo Xu & Nina Young',
    readersTheatre: ['Bea Moss, Cal Nash & Dee Owen, Elle Price, Fay Quinn', 'Gus Reed, Hana Stone & Ike Tran, June Vale, Kip Ward'],
  },
  unapprovedEntrants: [...new Set(allEntrantLabels)],
};
writeFileSync(resolve(HERE, 'expected.json'), `${JSON.stringify(expected, null, 2)}\n`);

console.log('Synthetic PDFs written:', {
  groups: expected.counts.groups,
  placements: expected.counts.placements,
  left: `${leftGroups.length} groups / ${leftRows} rows`,
  right: `${rightGroups.length} groups / ${rightRows} rows`,
  unapprovedEntrants: expected.unapprovedEntrants.length,
});
