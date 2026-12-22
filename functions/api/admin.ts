import { handleAdminRequest } from '../../netlify/functions/admin.ts';

interface PagesFunctionContext {
  request: Request;
  env: Record<string, string | undefined>;
}

/**
 * Cloudflare Pages Function for /api/admin.
 * Pages provides site variables and secrets on context.env.
 * The shared admin handler validates the session, saves to GitHub, and starts a build.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  return handleAdminRequest(context.request, context.env ?? {});
}
