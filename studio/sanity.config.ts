import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';
import { resultType } from './schemaTypes/result';
import { resultFieldTypes } from './schemaTypes/resultFields';
import { uploadResultsPdfTool } from './tools/UploadResultsPdf';

const projectId = process.env.SANITY_STUDIO_PROJECT_ID || 'lanier-results-local';
const dataset = process.env.SANITY_STUDIO_DATASET || 'production';

export default defineConfig({
  name: 'lanier-results',
  title: 'Lanier Speech & Debate Results',
  projectId,
  dataset,
  plugins: [
    structureTool({
      structure: (S) => S.documentTypeList('tournamentResult').title('Tournament Results'),
    }),
  ],
  schema: {
    types: [resultType, ...resultFieldTypes],
  },
  // Upload results PDF is listed first so it is the primary action in the coach Studio.
  tools: (prev) => [uploadResultsPdfTool, ...prev],
});
