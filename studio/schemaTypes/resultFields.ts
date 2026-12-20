import { defineField, defineType } from 'sanity';

export const teamAwardType = defineType({
  name: 'teamAward',
  title: 'Team award',
  type: 'object',
  fields: [
    defineField({
      name: 'label',
      title: 'Award label',
      type: 'string',
      description: 'Example: Overall, Sweepstakes, Overall School of Excellence.',
      validation: (rule) => rule.required().max(120),
    }),
    defineField({
      name: 'placement',
      title: 'Placement (optional)',
      type: 'string',
      description: 'Example: 1st, 2nd. Leave empty for a named award.',
      validation: (rule) => rule.max(60),
    }),
    defineField({
      name: 'note',
      title: 'Note (optional)',
      type: 'string',
      validation: (rule) => rule.max(300),
    }),
  ],
  preview: {
    select: { title: 'label', subtitle: 'placement' },
    prepare({ title, subtitle }) {
      return { title: title || 'Team award', subtitle: subtitle || 'Named award' };
    },
  },
});

export const placementType = defineType({
  name: 'placement',
  title: 'Placement',
  type: 'object',
  fields: [
    defineField({
      name: 'outcome',
      title: 'Outcome',
      type: 'string',
      description: 'Example: 1st, Finalist, Semifinalists, Co-champions.',
      validation: (rule) => rule.required().max(100),
    }),
    defineField({
      name: 'entrantDisplay',
      title: 'Approved display name (optional)',
      type: 'string',
      description:
        'Enter only an entrant display name that is approved by the school or coach for the public site. Leave empty to show the outcome without a name.',
      validation: (rule) => rule.max(160),
    }),
    defineField({
      name: 'note',
      title: 'Note (optional)',
      type: 'string',
      validation: (rule) => rule.max(300),
    }),
  ],
  preview: {
    select: { outcome: 'outcome', entrantDisplay: 'entrantDisplay' },
    prepare({ outcome, entrantDisplay }) {
      const title = outcome || 'Placement';
      return {
        title: entrantDisplay ? `${title} - ${entrantDisplay}` : title,
        subtitle: entrantDisplay ? 'Approved display name' : 'Outcome only (no name)',
      };
    },
  },
});

export const eventGroupType = defineType({
  name: 'eventGroup',
  title: 'Event group',
  type: 'object',
  fields: [
    defineField({
      name: 'event',
      title: 'Event',
      type: 'string',
      validation: (rule) => rule.required().max(120),
    }),
    defineField({
      name: 'division',
      title: 'Division (optional)',
      type: 'string',
      description: 'Example: Novice, Varsity, Championship.',
      validation: (rule) => rule.max(80),
    }),
    defineField({
      name: 'note',
      title: 'Event note (optional)',
      type: 'string',
      description: 'Use for a team close-out, tie or other context.',
      validation: (rule) => rule.max(400),
    }),
    defineField({
      name: 'placements',
      title: 'Placements',
      type: 'array',
      of: [{ type: 'placement' }],
    }),
  ],
  preview: {
    select: { event: 'event', division: 'division', placements: 'placements' },
    prepare({ event, division, placements }) {
      const count = Array.isArray(placements) ? placements.length : 0;
      const parts = [division, count === 1 ? '1 placement' : `${count} placements`].filter(Boolean);
      return { title: event || 'Event group', subtitle: parts.join(' - ') };
    },
  },
});

export const sourceType = defineType({
  name: 'source',
  title: 'Public source link',
  type: 'object',
  fields: [
    defineField({
      name: 'label',
      title: 'Label',
      type: 'string',
      validation: (rule) => rule.required().max(140),
    }),
    defineField({
      name: 'url',
      title: 'HTTPS URL',
      type: 'url',
      validation: (rule) =>
        rule.required().custom((value) => {
          if (typeof value !== 'string' || !value.trim()) return 'Enter a public HTTPS link.';
          try {
            const url = new URL(value);
            return url.protocol === 'https:' ? true : 'Public source links must use HTTPS.';
          } catch {
            return 'Enter a valid URL.';
          }
        }),
    }),
  ],
  preview: {
    select: { title: 'label', subtitle: 'url' },
  },
});

export const resultFieldTypes = [teamAwardType, placementType, eventGroupType, sourceType];
