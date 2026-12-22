# Lanier Speech & Debate

The public site loads 86 sourced tournaments from 2015 to 2025, with 2,238 placements and 2,193 named entries. The coach editor reads tournament PDFs locally and opens a draft for review and publishing.

```sh
npm ci
npm run dev
```

Open [the local site](http://localhost:4321/). Run `npm run build` for the static release in `site/dist`.

- [Recovery coverage](migration/inventory/coverage.md) and [record-by-record sources](migration/inventory/recovered.csv)
- [Run the archive recovery again](docs/MAINTENANCE.md#historical-recovery)
- [Coach guide](docs/COACH_GUIDE.md) and [site maintenance](docs/MAINTENANCE.md)
- [PDF importer notes](PDF_IMPORT.md) and [original archive research](ARCHIVE_RECOVERY.md)

The site uses the recovered dataset without cloud credentials. The hosted coach workflow needs the team's Sanity project and a connected production build.

## Coach admin

A single admin account posts tournament results at `/admin/` (footer link **Coach sign-in**). The coach uploads a results PDF in the browser, checks the title and date, and selects **Publish result**. A serverless function at `/api/admin` checks the password and saves the result as a JSON file in `migration/published/` in the GitHub repo. The site build reads those files next to the archive, so no Sanity account is needed. In local dev, the result is saved to `.generated/published/` instead. The same handler runs on Cloudflare Pages (`functions/api/admin.ts`) and Netlify (`netlify/functions/admin.ts`). Set `LANIER_ADMIN_PASSWORD`, `GITHUB_TOKEN`, `GITHUB_REPO`, optional `GITHUB_BRANCH`, `GITHUB_RESULTS_DIR` and `LANIER_BUILD_HOOK_URL` on the host. See [Cloudflare Pages setup](docs/CLOUDFLARE_PAGES.md) and [docs/COACH_GUIDE.md](docs/COACH_GUIDE.md#setup-school-owner-once).
