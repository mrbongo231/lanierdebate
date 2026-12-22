# Post a tournament result

1. Open the website and select **Coach sign-in** in the footer. It goes to `/admin/`.
2. Enter the admin password. Only this one account can post results.
3. Select a tournament results PDF. The page reads the file in your browser. The PDF is not uploaded.
4. Check the tournament title and date. Change them if needed. Leave the date empty if the report has no date.
5. Select **Publish result**. The page saves the result as a small file in the site repository. When the host rebuilds the site, the new page goes live. Open the new result link after a minute or two.

The new result page appears in the results list and on its year page after the rebuild. Posting the same report again with the same title and date updates the same page.

Check the entrant names in the preview before you publish. Entrant names from the PDF are saved to the result page with each placement. To remove a bad or incomplete result, sign in and use **Delete a result** on the coach page. Select **Delete** and confirm.

## Notes

- Use a selectable-text PDF, up to 15 MiB and 40 pages. A scanned PDF has no selectable text. The page shows a clear error.
- A PDF with more than one tournament is rejected. Upload one report per file.
- If the title was changed after a result was published, the result gets a new URL. If a different result already uses that URL, the page asks for a different title or date.
- Local test: on `npm run dev`, **Publish result** saves the result to `.generated/published/` on your computer. No account is needed. Delete that folder to remove test results.

## Setup (school owner, once)

Publishing needs a GitHub token and the site repository. No Sanity account is needed. A GitHub token is free.

1. Make a GitHub token for the site repository. Use a fine-grained token with **Contents: Read and write** only. Keep it private.
2. Set these variables on the host (Cloudflare Pages or Netlify). See [CLOUDFLARE_PAGES.md](CLOUDFLARE_PAGES.md) for Cloudflare Pages steps:

| Variable | Value |
| --- | --- |
| `LANIER_ADMIN_PASSWORD` | A long password for the coach admin account. |
| `LANIER_SESSION_SECRET` | Optional. A random string used to sign the sign-in cookie. |
| `GITHUB_TOKEN` | The GitHub token from step 1. Keep it on the host only. |
| `GITHUB_REPO` | The site repository, in `owner/name` form. |
| `GITHUB_BRANCH` | Optional. Defaults to `main`. |
| `GITHUB_RESULTS_DIR` | Optional. Defaults to `migration/published`. |
| `LANIER_CONTENT_MODE` | Keep `archive`. The build reads the 86 archive results and the published result files. |
| `LANIER_BUILD_HOOK_URL` | Optional. A Netlify build hook or Cloudflare Pages deploy hook URL. Both hosts usually rebuild on the new commit without it. |
| `LANIER_SITE_URL` | The public HTTPS site origin. |

Then set the variables and deploy. The admin password is the only login. Do not share it in the repository.

The older Sanity Studio is still in the repository for optional editor work, but the site does not need Sanity.
