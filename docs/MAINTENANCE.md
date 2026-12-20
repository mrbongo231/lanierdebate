# Maintain the Lanier Speech & Debate site

## Local and release checks

```sh
npm ci
npm run dev
npm run check
npm test
npm run build
npm run test:e2e
```

The default `archive` mode reads `migration/approved/results.ndjson`. The build validates the records, writes an atomic snapshot, generates static routes, and checks internal links, redirects, and private-data markers. Browser tests use a separate preview port. Synthetic records and test PDFs are under `tests/fixtures` only.

The [coverage report](../migration/inventory/coverage.md) and [source ledger](../migration/inventory/recovered.csv) describe the recovery and what is still missing. Add new source-backed records to the NDJSON and ledger when maintaining the static archive. Keep the slug and ID stable when correcting them. The public site distinguishes known event dates from report publication dates.

## Switch on coach publishing

1. Configure a school-owned Sanity project and dataset. Use the permissions available on the school's approved plan. Configure `SANITY_STUDIO_PROJECT_ID` and `SANITY_STUDIO_DATASET`, then run `npm run studio:dev` for local Studio work. Deploy the Studio when approved.
2. With the team's authorized accounts, dry-run `npm run cms:import`, review the batch, and import to the target dataset using the options in `scripts/make-import.ts`. Publish the approved historical collection before switching the public site to CMS mode. The import avoids overwriting existing records. Prefer correcting existing records in Studio if previously imported.
3. In the host's production environment set `LANIER_CONTENT_MODE=cms`, `SANITY_PROJECT_ID`, `SANITY_DATASET`, `LANIER_SITE_URL` and `LANIER_STUDIO_URL`. Use a read token only for a private dataset. In CMS mode the published collection is authoritative. Before this cutover, `archive` mode can publish the recovered collection using only the site's verified HTTPS origin.
4. Connect the production build hook to a Sanity webhook for published `tournamentResult` creates, edits, and deletions. Keep draft events disabled. Verify that publishing a PDF-based draft rebuilds its route, corrections preserve the URL, and unpublishing removes it. Test with a staging dataset before a live account or DNS change.
5. Export the dataset periodically into school-controlled storage. Keep the team repository, host, Studio and domain in accounts a second authorized owner can access.

The PDF parser and review flow were tested on the original Woodlands report locally. Account sign-in, writes to a hosted dataset, and production webhooks require the school's environment.

## Historical recovery

```sh
npm run recover:restore                            # dry run using cached evidence
npm run recover:restore -- --wayback                # try public captures and cache readable pages
npm run recover:restore -- --html /path/to/saved-html --apply
npm run recover:inventory -- --input /path/to/saved-sources
npm run recover:extract -- --input /path/to/saved-html
npm run cms:import
```

The restore command uses no model, paid API, or account. It chooses the matching archived post by title and post date using `migration/inventory/post-map.json`, then matches event, division, and placements. It preserves team entries, ignores unsupported matches, and reports new tournament candidates and conflicts in `.recovery-work/restoration-report.json`. For a confirmed new tournament, add the post identity and a `tournament` object with its public title and any verified team awards. Then rerun with `--apply`. Re-running the same evidence leaves the result data stable.

The current workspace has cached indexed evidence in `.recovery-work/indexed-posts.json`. `--input /path/to/indexed-posts.json` accepts an array of objects with `title`, ISO post `date`, public `source` URL and the published results `body` as text with one row per line. Wayback recovery respects rate limits and falls back to saved sources. Keep raw PDFs, archived bodies, and private entrant review files outside the public build. `migration/inventory/recovered.csv` tracks the source and placement coverage for every result.
