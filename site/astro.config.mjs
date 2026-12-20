import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRootEnv, isStaging } from '../scripts/env.ts';
import { prepareResults } from '../scripts/prepare-results.ts';
import { handleAdminRequest } from '../netlify/functions/admin.ts';

loadRootEnv();

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Local dev saves published results to a gitignored folder, so no accounts are needed.
if (!process.env.LANIER_LOCAL_PUBLISH_DIR) {
  process.env.LANIER_LOCAL_PUBLISH_DIR = resolve(projectRoot, '.generated/published');
  process.env.LANIER_LOCAL_ROOT = projectRoot;
}

const staging = isStaging(process.env);
const siteUrl = (process.env.LANIER_SITE_URL || 'http://localhost:4321').trim().replace(/\/+$/u, '');

/** Serve /api/admin during `npm run dev` so the coach page can be tested locally. */
function localAdminApi() {
  return {
    name: 'lanier-local-admin-api',
    configureServer(server) {
      // Register after Astro adds its own middlewares, so this handler runs first.
      return () => {
        server.middlewares.stack.unshift({
          route: '',
        handle(req, res, next) {
          const reqUrl = req.url ?? '/';
          if (!reqUrl.startsWith('/api/admin')) return next();
          const chunks = [];
          req.on('data', (chunk) => chunks.push(chunk));
          req.on('end', async () => {
            try {
              const url = new URL(reqUrl, `http://${req.headers.host ?? 'localhost:4321'}`);
              const headers = new Headers();
              for (const [key, value] of Object.entries(req.headers)) {
                if (typeof value === 'string') headers.set(key, value);
              }
              const method = req.method ?? 'GET';
              const request = new Request(url, {
                method,
                headers,
                body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
              });
              const response = await handleAdminRequest(request, process.env);
              const action = url.searchParams.get('action');
              const changed = response.ok && (action === 'publish' || action === 'delete');
              if (changed) {
                // Refresh the results snapshot so the page list is correct right away.
                await prepareResults({ root: projectRoot });
              }
              res.statusCode = response.status;
              response.headers.forEach((value, key) => res.setHeader(key, value));
              res.end(Buffer.from(await response.arrayBuffer()));
              if (changed) {
                // Dev caches the route list at start. Restart in the background so pages come and go.
                setTimeout(() => {
                  server.restart().catch(() => {});
                }, 100);
              }
            } catch {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: 'The admin request failed. Try again.' }));
            }
          });
          req.on('error', () => {
            res.statusCode = 500;
            res.end();
          });
        },
        });
      };
    },
  };
}

export default defineConfig({
  vite: { plugins: [localAdminApi()] },
  site: siteUrl,
  output: 'static',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  build: { format: 'directory' },
  integrations: staging ? [] : [sitemap({ filter: (page) => !new URL(page).pathname.startsWith('/admin/') })],
});
