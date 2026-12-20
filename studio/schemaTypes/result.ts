import { defineField, defineType } from 'sanity';
import { FIRST_ARCHIVE_YEAR, buildSlug, isRealCalendarDate, isRealMonth, isValidSlug, stripDraftsPrefix } from '@lanier/shared/results';
import { todayInChicago } from '../lib/pdf-drafts';

type DocLike = Record<string, unknown>;

function dateValueRule(field: 'startDate' | 'endDate' | 'postedOn', value: unknown, context: { document?: unknown }): true | string {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string' || !isRealCalendarDate(value)) return 'Enter a real calendar date (YYYY-MM-DD).';
  const document = (context.document ?? {}) as DocLike;
  if (field === 'startDate') {
    if (document.datePrecision !== 'exact') return 'Only set a start date when precision is Exact.';
    if (typeof document.archiveYear === 'number' && Number(value.slice(0, 4)) !== document.archiveYear) {
      return 'Archive year must match the start date year.';
    }
  }
  if (field === 'endDate') {
    if (document.datePrecision !== 'exact') return 'Only set an end date when precision is Exact.';
    const start = typeof document.startDate === 'string' ? document.startDate : null;
    if (start && value < start) return 'End date must be on or after the start date.';
  }
  return true;
}

export const resultType = defineType({
  name: 'tournamentResult',
  title: 'Tournament Result',
  type: 'document',
  groups: [
    { name: 'details', title: 'Tournament details', default: true },
    { name: 'awards', title: 'Team awards' },
    { name: 'events', title: 'Event results' },
    { name: 'content', title: 'Summary and sources' },
    { name: 'approval', title: 'Approval' },
  ],
  fields: [
    defineField({
      name: 'title',
      title: 'Tournament title',
      type: 'string',
      group: 'details',
      description: 'The tournament name as it should appear publicly.',
      validation: (rule) => rule.required().min(1).max(140),
    }),
    defineField({
      name: 'slug',
      title: 'Public URL slug',
      type: 'slug',
      group: 'details',
      description: 'Generated once from archive year and title. Keep it stable when the title changes.',
      options: {
        source: (document: Record<string, unknown>) => {
          const year = typeof document.archiveYear === 'number' ? document.archiveYear : FIRST_ARCHIVE_YEAR;
          return buildSlug(year, String(document.title ?? 'tournament'));
        },
        maxLength: 100,
      },
      validation: (rule) =>
        rule.required().custom(async (value, context) => {
          const current = value?.current;
          if (!current) return 'Required';
          if (!isValidSlug(current)) {
            return 'Use lowercase ASCII words or digits separated by single hyphens (max 100 characters). Reserved words such as "year" are not allowed.';
          }
          try {
            const document = (context.document ?? {}) as DocLike & {
              getClient?: (options?: { apiVersion?: string }) => {
                fetch: (query: string, params: Record<string, unknown>) => Promise<number>;
              };
            };
            const client = document.getClient?.({ apiVersion: '2025-02-19' });
            if (!client) return true;
            const publishedId = stripDraftsPrefix(String(document._id ?? ''));
            const count = await client.fetch(
              `count(*[_type == "tournamentResult" && slug.current == $slug && !(_id in [$draftId, $publishedId])])`,
              { slug: current, draftId: `drafts.${publishedId}`, publishedId },
            );
            return count > 0 ? 'This slug is already used by another result. Choose a different slug.' : true;
          } catch {
            return true;
          }
        }),
    }),
    defineField({
      name: 'archiveYear',
      title: 'Archive year',
      type: 'number',
      group: 'details',
      description: 'Year used for year pages. Defaults to the current year until the event date is confirmed.',
      initialValue: () => Number(todayInChicago().slice(0, 4)),
      validation: (rule) =>
        rule
          .required()
          .integer()
          .min(FIRST_ARCHIVE_YEAR)
          .custom((value, context) => {
            if (typeof value !== 'number' || !Number.isInteger(value)) return 'Enter a whole year.';
            if (value < FIRST_ARCHIVE_YEAR) return `Use ${FIRST_ARCHIVE_YEAR} or later.`;
            const document = (context.document ?? {}) as DocLike;
            if (document.datePrecision === 'exact' && typeof document.startDate === 'string' && document.startDate) {
              if (Number(document.startDate.slice(0, 4)) !== value) return 'Archive year must match the start date year.';
            }
            if (document.datePrecision === 'month' && typeof document.eventMonth === 'string' && document.eventMonth) {
              if (Number(document.eventMonth.slice(0, 4)) !== value) return 'Archive year must match the event month year.';
            }
            return true;
          }),
    }),
    defineField({
      name: 'datePrecision',
      title: 'Date precision',
      type: 'string',
      group: 'details',
      options: {
        list: [
          { title: 'Exact date (or date range)', value: 'exact' },
          { title: 'Month only', value: 'month' },
          { title: 'Year only', value: 'year' },
          { title: 'Date unknown', value: 'unknown' },
        ],
        layout: 'radio',
      },
      initialValue: 'exact',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'startDate',
      title: 'Start date',
      type: 'date',
      group: 'details',
      description: 'Actual tournament date, not the post or capture date.',
      hidden: ({ document }) => document?.datePrecision !== 'exact',
      validation: (rule) =>
        rule.custom((value, context) => {
          const base = dateValueRule('startDate', value, context);
          if (base !== true) return base;
          const document = (context.document ?? {}) as DocLike;
          if (document.datePrecision === 'exact' && !value) return 'Exact precision requires a start date.';
          return true;
        }),
    }),
    defineField({
      name: 'endDate',
      title: 'End date (optional)',
      type: 'date',
      group: 'details',
      description: 'Use only when the tournament spans more than one day.',
      hidden: ({ document }) => document?.datePrecision !== 'exact',
      validation: (rule) => rule.custom((value, context) => dateValueRule('endDate', value, context)),
    }),
    defineField({
      name: 'eventMonth',
      title: 'Event month',
      type: 'string',
      group: 'details',
      description: 'Month of the tournament as YYYY-MM.',
      hidden: ({ document }) => document?.datePrecision !== 'month',
      validation: (rule) =>
        rule.custom((value, context) => {
          const document = (context.document ?? {}) as DocLike;
          if (document.datePrecision !== 'month') return true;
          if (typeof value !== 'string' || !value) return 'Month precision requires a month (YYYY-MM).';
          if (!isRealMonth(value)) return 'Use YYYY-MM with month 01-12.';
          if (typeof document.archiveYear === 'number' && Number(value.slice(0, 4)) !== document.archiveYear) {
            return 'Archive year must match the event month year.';
          }
          return true;
        }),
    }),
    defineField({
      name: 'postedOn',
      title: 'Posted date',
      type: 'date',
      group: 'details',
      description: 'Date this result is posted. Defaults to today in America/Chicago. Corrections leave it unchanged.',
      initialValue: () => todayInChicago(),
      validation: (rule) =>
        rule.required().custom((value, context) => {
          const base = dateValueRule('postedOn', value, context);
          if (base !== true) return base;
          if (!value) return 'Enter the posted date (YYYY-MM-DD).';
          return true;
        }),
    }),
    defineField({
      name: 'location',
      title: 'Location (optional)',
      type: 'string',
      group: 'details',
      description: 'City, host school or venue suitable for the public site.',
      validation: (rule) => rule.max(120),
    }),
    defineField({
      name: 'teamAwards',
      title: 'Team awards',
      type: 'array',
      group: 'awards',
      of: [{ type: 'teamAward' }],
      initialValue: [],
      description:
        'Overall sweepstakes, large-school sweepstakes or named team awards. Keep "Overall" as the label when the report uses it.',
    }),
    defineField({
      name: 'eventGroups',
      title: 'Event results',
      type: 'array',
      group: 'events',
      of: [{ type: 'eventGroup' }],
      initialValue: [],
      description: 'Grouped placements in source order. Use outcome-only rows when a display name is not approved.',
    }),
    defineField({
      name: 'summary',
      title: 'Summary (optional)',
      type: 'text',
      rows: 3,
      group: 'content',
      description: 'Short plain-text context, paraphrased for legacy results. Max 600 characters.',
      validation: (rule) => rule.max(600),
    }),
    defineField({
      name: 'sources',
      title: 'Public source links (optional)',
      type: 'array',
      group: 'content',
      of: [{ type: 'source' }],
      initialValue: [],
      description: 'Approved HTTPS links only. Keep uploaded PDFs out of the CMS.',
    }),
    defineField({
      name: 'origin',
      title: 'Origin',
      type: 'string',
      group: 'approval',
      options: {
        list: [
          { title: 'Coach', value: 'coach' },
          { title: 'Archive', value: 'archive' },
        ],
      },
      initialValue: 'coach',
      readOnly: true,
    }),
    defineField({
      name: 'completeness',
      title: 'Completeness',
      type: 'string',
      group: 'approval',
      options: {
        list: [
          { title: 'Complete', value: 'complete' },
          { title: 'Partial (confirmed facts only)', value: 'partial' },
        ],
      },
      initialValue: 'complete',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'approvedForPublicSite',
      title: 'Approved for the public site',
      type: 'boolean',
      group: 'approval',
      description: 'Confirm the public content before publishing. Drafts stay private until this is checked and published.',
      initialValue: false,
      validation: (rule) =>
        rule.required().custom((value) => (value === true ? true : 'Confirm that this result is approved for the public site before publishing.')),
    }),
  ],
  preview: {
    select: {
      title: 'title',
      archiveYear: 'archiveYear',
      datePrecision: 'datePrecision',
      startDate: 'startDate',
      eventMonth: 'eventMonth',
      approved: 'approvedForPublicSite',
    },
    prepare({ title, archiveYear, datePrecision, startDate, eventMonth, approved }) {
      const dateLabel =
        startDate || (datePrecision === 'month' ? eventMonth : '') || (datePrecision === 'exact' || datePrecision === 'month' ? 'No date' : datePrecision || '');
      return {
        title: title || 'Untitled result',
        subtitle: [archiveYear, dateLabel, approved ? 'Approved' : 'Not approved yet'].filter(Boolean).join(' - '),
      };
    },
  },
});
