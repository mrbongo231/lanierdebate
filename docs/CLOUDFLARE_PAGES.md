# Deploy on Cloudflare Pages

The site is a static Astro build in `site/dist` plus one function at `/api/admin` in `functions/api/admin.ts`. Cloudflare Pages runs both for free. No Sanity account is needed.

## First setup (school owner, once)

1. Sign in at https://dash.cloudflare.com and open **Workers & Pages**.
2. Select **Create** and then **Pages**. Choose **Connect to Git**.
3. Pick the GitHub repository `mrbongo231/lanierdebate`. Allow Cloudflare to read it.
4. Name the project `lanier-speech-debate`. The name must match `name` in `wrangler.toml`.
5. Set the build settings:
   - Production branch: `main`
   - Build command: `npm run build`
   - Build output directory: `site/dist`
   - Root directory: leave empty (the repository root)
6. Open **Settings** > **Variables and Secrets** and add these in the **Production** area:

   | Variable | Value | Type |
   | --- | --- | --- |
   | `LANIER_ADMIN_PASSWORD` | A long password for the coach admin account. | Secret |
   | `LANIER_SESSION_SECRET` | Optional. A random string used to sign the sign-in cookie. | Secret |
   | `GITHUB_TOKEN` | Fine-grained GitHub token with **Contents: Read and write** on the site repository. | Secret |
   | `GITHUB_REPO` | `mrbongo231/lanierdebate` | Plain text |
   | `GITHUB_BRANCH` | `main` (optional, defaults to `main`) | Plain text |
   | `GITHUB_RESULTS_DIR` | `migration/published` (optional) | Plain text |
   | `LANIER_CONTENT_MODE` | `archive` | Plain text |
   | `LANIER_SITE_URL` | The public HTTPS address, for example `https://lanier-speech-debate.pages.dev` | Plain text |
   | `LANIER_STAGING` | `0` | Plain text |
   | `LANIER_BUILD_HOOK_URL` | Optional. A Cloudflare Pages deploy hook URL. Cloudflare rebuilds on each GitHub commit without it. | Secret or plain text |

7. Deploy. The first build makes the site at `https://lanier-speech-debate.pages.dev`.

`wrangler.toml` sets `compatibility_flags = ["nodejs_compat"]`. The admin function needs this flag to use Node crypto and file modules. Keep the file in the repository root.

## How publishing works

1. The coach signs in at `/admin/`. The Pages Function at `functions/api/admin.ts` handles the request.
2. **Publish result** saves one JSON file in `migration/published/` in GitHub. **Delete** removes it.
3. The GitHub commit starts a new Cloudflare Pages build. The site is live again in about one to two minutes.
4. If the commit does not start a build, add a Pages deploy hook (`Settings` > `Builds & deployments` > `Deploy hooks`) and set its URL as `LANIER_BUILD_HOOK_URL`.

## Notes

- The function uses the same handler as the Netlify function (`netlify/functions/admin.ts`). One code path serves both hosts.
- `LANIER_SITE_URL` must use HTTPS in production. The build stops with an error if it is missing.
- For Preview builds, set `LANIER_STAGING=1` in the **Preview** variables so preview pages are not indexed. The admin function is available on previews too.
- Node version comes from `.nvmrc` (`22.23.4`). Or set `NODE_VERSION=22.23.4` in the build variables.
- Local admin test: run `npm run dev` and open `http://localhost:4321/admin/`. Results save to `.generated/published/`.
- To test the Pages Function locally you can run `npx wrangler pages dev site/dist`. Add local test secrets in a `.dev.vars` file, which is gitignored.
