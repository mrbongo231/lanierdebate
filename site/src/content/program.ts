export const PROGRAM = {
  name: 'Lanier Speech & Debate',
  schoolName: 'Lanier Middle School',
  foundingYear: 1997,
  coachName: 'Franz Hill',
  officialProgramUrl:
    'https://lanier.houstonisd.org/our-athletics-extracurriculars/clubs-organizations/debate',
  schoolContactUrl: 'https://lanier.houstonisd.org/our-school/contact-us',
  archivedHomepageUrl: 'https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/',
};

/**
 * The about page names the coach only after the school confirms the name.
 * Set LANIER_COACH_CONFIRMED=1 at build time after confirmation.
 */
export const COACH_CONFIRMED = process.env.LANIER_COACH_CONFIRMED === '1';
