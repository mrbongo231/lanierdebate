# Archive recovery and source inventory

## Confirmed starting points

| Source | What was observed on December 20, 2026 |
| --- | --- |
| [Wayback calendar for the old homepage](https://web.archive.org/web/20260000000000*/www.lanierspeechanddebate.org) | Chrome showed 95 saves of the homepage URL from September 5, 2015 through August 19, 2026. This is a calendar count for the homepage. |
| [August 19, 2026 homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) | Chrome displayed navigation, a blog with ten posts, a “Previous” link, a sidebar with 55 monthly links, and the markup for results. The newest post visible on that capture was dated November 17, 2025. Stylesheet links were present but no corresponding stylesheets had loaded in that replay. |
| [September 5, 2015 homepage capture](https://web.archive.org/web/20150905192453/www.lanierspeechanddebate.org) | Listed by the calendar as the earliest homepage capture. Its body still needs inspection. |
| [Wayback host URL inventory](https://web.archive.org/web/*/www.lanierspeechanddebate.org*) | The calendar links to this wider list. Use it for captures of subpages, posts and assets. |
| [Official HISD debate page](https://lanier.houstonisd.org/our-athletics-extracurriculars/clubs-organizations/debate) | Current public program description. It links to the historical team domain. |

The browser worked for the Wayback calendar and August replay. Direct requests from the shell in this workspace could not resolve the hosts, and the web lookup tool could not open the Wayback/CDX URLs or the direct old site pages. Search still returned indexed copies of many old posts. If shell access is still unavailable when you implement, continue via the browser or authorized source files and keep the recovery scripts runnable against files saved locally. A listed link is a candidate until its body is verified.

## Exact observed paths

The August replay contains these navigation targets. Preserve the original path in the inventory even when the new route differs.

| Legacy path | Candidate new destination |
| --- | --- |
| `/` | `/`, with recent results |
| `/6th-grade-debate.html` | `/join/#grade-6` once the section is approved |
| `/7th-grade-debate.html` | `/join/#grade-7` once the section is approved |
| `/8th-grade-debate.html` | `/join/#grade-8` once the section is approved |
| `/lanier-speech--debate-resources.html` | `/resources/` |
| `/tournament-forms.html` | `/resources/#tournament-forms` with the approved replacement channel |
| `/latest-lanier-speech--debate-news/previous/2` | Historical discovery path. Map subsequent pagination paths only if a usable page or index exists. |

Check the news root `/latest-lanier-speech--debate-news` and its slash/HTML variants where observed, then redirect the verified news root to `/results/`. The body wrapper in the August homepage replay was `.blog-post`, title link `.blog-title a`, date `.date-text`, and post content `.blog-content` with nested `.paragraph` markup. Example outer IDs were `blog-post-502899028412610311` and `blog-post-228068921192794282`. Verify selectors on older templates and on permalink pages. [August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) · [Observed previous-posts link](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/previous/2)

### 55 monthly paths linked in the August replay

Prefix each `MM-YYYY` with `/latest-lanier-speech--debate-news/archives/`. Extract these links directly from saved HTML where possible. Begin with this list if a new scrape is blocked. The absence of a month says only that this sidebar did not link it, and its presence does not guarantee that Wayback saved the target.

| Year | Months linked in the homepage sidebar |
| --- | --- |
| 2015 | `07-2015`, `08-2015`, `09-2015`, `10-2015`, `12-2015` |
| 2016 | `08-2016` |
| 2017 | None shown |
| 2018 | `08-2018`, `09-2018`, `10-2018`, `11-2018`, `12-2018` |
| 2019 | `01-2019`, `02-2019`, `04-2019`, `08-2019`, `10-2019`, `11-2019` |
| 2020 | `01-2020`, `10-2020`, `12-2020` |
| 2021 | `01-2021`, `02-2021`, `03-2021`, `10-2021`, `11-2021`, `12-2021` |
| 2022 | `02-2022`, `03-2022`, `04-2022`, `08-2022`, `09-2022`, `10-2022`, `11-2022`, `12-2022` |
| 2023 | `02-2023`, `04-2023`, `05-2023`, `06-2023`, `08-2023`, `09-2023`, `10-2023`, `11-2023`, `12-2023` |
| 2024 | `01-2024`, `02-2024`, `04-2024`, `06-2024`, `08-2024`, `09-2024`, `10-2024` |
| 2025 | `01-2025`, `07-2025`, `08-2025`, `10-2025`, `11-2025` |
| 2026 | None shown |

The archive month is the post month. Do not filter out a 2015 result simply because it was discussed in a later post, or count an old tournament as a 2026 event because the homepage was captured in 2026. [August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/)

### Factual records for the first review batch

These are research inputs for the next agent. Keep dates and qualifiers shown here, then verify individual rows from primary results or Coach Hill’s records. The words “indexed copy” mean that the source was available in search extracts even when a direct fetch failed.

| Tournament or lead | Supported team result and date detail | Evidence and action |
| --- | --- | --- |
| 2015 NSDA Middle School Nationals, Dallas | Overall School of Excellence. The July 8 team post describes the June event. NSDA’s published timeline gives June 17–19, 2015. | [Indexed July 2015 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/07-2015) · [2015 Summer Rostrum](https://embed-rech-01.dialog.cm/speechanddebate/docs/2015_summer_rostrum_web) |
| Bellaire Novice Extravaganza | September 11–12, 2015. Team reported winning records in multiple debate formats and listed a first-place Public Forum pair. Keep tournament and post dates separate. | [Indexed September 2015 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/09-2015) |
| Klein Oak Tournament | October 24, 2015. First in sweepstakes. Posted October 28. | [Indexed October 2015 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/10-2015) |
| Bellaire Forensic Tournament | First overall and first in individual events according to the October 28, 2015 post. Event date still to verify. This is a separate post from Klein Oak and a separate event from the September Bellaire Novice Extravaganza. | [Indexed October 2015 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/10-2015) |
| Fort Lauderdale nationals post dated December 15, 2015 | The old post labels the venue Fort Lauderdale and reports the Overall School of Excellence award. Some event placements also appear in published 2018 results. Dallas is independently documented for the June 2015 middle-school nationals. | Leave the Fort Lauderdale record on hold until the original and official records explain the mismatch. Compare rows before merging or assigning a tournament year. [Indexed December 2015 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/12-2015) · [2018 NSDA Tabroom event](https://www.tabroom.com/index/tourn/schools.mhtml?tourn_id=9363) · [NSDA’s 2018 results release](https://www.globenewswire.com/news-release/2018/07/12/1536639/0/en/The-National-Speech-Debate-Association-announces-2018-National-Middle-School-Champions.html?culture=en-us) |
| 2017 NSDA Middle School Nationals | A contemporary report describes a Lanier Public Forum championship and an Overall School of Excellence award. | The August homepage sidebar has no 2017 month links. Use the report as a lead and corroborate with an official results packet or coach records. [July 2017 report](https://indoamerican-news.com/local-teens-are-national-champions-in-public-forum-debate/) |
| 2018 Klein Oak Middle School Tournament | First in large-school sweepstakes and a citizenship award. The November 6 post described the preceding weekend. | [Indexed November 2018 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/11-2018) |
| 2019 Oak Ridge and TJSDA State | The April archive gives a second-place Oak Ridge sweepstakes finish and describes second at TJSDA State. The August homepage sidebar includes 2019 under TJSDA State Sweepstakes. | Verify which award or division the sidebar and State post describe before putting either on an honors list. [Indexed April 2019 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/04-2019) · [August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) |
| Spring High School tournament | December 12, 2020, first in sweepstakes. | [Indexed December 2020 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/12-2020) |
| Olle Invitational | Third place in the headline of the March 7, 2021 post. Confirm the event date and award category from the full post or tournament results. | [Indexed March 2021 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/03-2021) |
| Westfield tournament | First in sweepstakes in a March 6, 2022 post. | [Indexed March 2022 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/03-2022) |
| 2023 TJSDA State | First in overall sweepstakes according to the May 1, 2023 post. | [Indexed May 2023 team archive](https://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/archives/05-2023) |
| Austin High School tournament | Second-place sweepstakes, posted October 21, 2024. The post reports Lanier pairs closing out the Public Forum semifinals. | [Observed Austin results permalink](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/2nd-place-sweeps-pf-semis-close-out-at-austin-hs) · [Readable August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) |
| 2025 NSDA Middle School Nationals | Overall School of Excellence, reported in a July 4 post. | [Observed 2025 Nationals permalink](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/july-04th-2025) · [Readable August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) |
| 2025 Top Dawg Invitational and Klein Oak | Two results posts, October 29 and November 17, respectively. The August replay exposes the post bodies. | [Observed Top Dawg permalink](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/team-6th-graders-shine-at-top-dawg-invitational) · [Observed Klein Oak permalink](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/latest-lanier-speech--debate-news/team-returns-to-klein-oak-first-time-since-2019) · [Readable August homepage replay](https://web.archive.org/web/20260819210335/http://www.lanierspeechanddebate.org/) |

## Recover original HTML, assets, and post data

### 1. Make a source manifest

Create `migration/inventory/sources.csv` with these columns. Put one row per observed capture or fallback source. Store linked stylesheets and attachments as separate source rows.

```csv
sourceId,kind,originalUrl,replayUrl,captureAtUtc,retrievedAtUtc,httpStatus,mimeType,status,localFile,notes
```

Use stable IDs such as `S0001`. Statuses are `discovered`, `readable`, `partial`, `unavailable`, `out-of-scope`, or `duplicate`; use notes for specifics. Record the actual replay URL and UTC timestamp after redirects. A search extract has no Wayback timestamp. A source file identifier in the manifest can point to a school-authorized local working directory outside the repo.

### 2. Inventory Wayback captures

Start with the homepage snapshots, domain URL inventory, archive month links, the previous-page chain, and every post permalink. Then use the official CDX endpoint where available. Run a date-limited request first and divide the search by year if it is incomplete. Retrieve successful HTML separately from asset and redirect inventories where useful. Omit `collapse` on a targeted rerun if the first body is damaged and alternate captures may help. [Internet Archive CDX server documentation](https://github.com/internetarchive/wayback/blob/master/wayback-cdx-server/README.md)

```sh
# Run from the future project root, into the ignored recovery-work directory.
mkdir -p .recovery-work
curl --fail --location --max-time 30 --get \
  --data-urlencode 'url=lanierspeechanddebate.org' \
  --data-urlencode 'matchType=domain' \
  --data-urlencode 'from=2015' --data-urlencode 'to=2016' \
  --data-urlencode 'output=json' \
  --data-urlencode 'fl=timestamp,original,statuscode,mimetype,digest' \
  --data-urlencode 'filter=statuscode:200' \
  'https://web.archive.org/cdx/search/cdx' \
  -o .recovery-work/cdx-2015-2016.json
```

Use the JSON header row for column names. Treat a missing, non-JSON, or truncated response as an incomplete inventory, log it, and use smaller queries or the UI. Keep HTTP and HTTPS plus apex and `www` candidates in the source manifest. Canonicalize to a normalized path only for local comparison, with the original URL retained. The `id_` replay form is `https://web.archive.org/web/{timestamp}id_/{original}` and may omit the replay banner and rewrites. Keep the standard replay URL for human review. If a capture is missing, try adjacent dates for the same original path, then the standard replay, official tournament postings, and coach records. Fetch public resources at a low rate, respect service restrictions, and resume using the manifest.

### 3. Diagnose and preserve the legacy CSS

Stylesheet URLs observed in the August replay included the following. Try each exact archived URL and, separately, query the capture index for the exact original asset URL including its query string. If no result appears, query the same asset path without the query string and look for older captures. A stylesheet recovered from a different date needs its own provenance.

- [Site theme `files/main_style.css?1763433156`](https://web.archive.org/web/20260819210335cs_/http://www.lanierspeechanddebate.org/files/main_style.css?1763433156)
- [Weebly `sites.css?buildTime=1763410843`](https://web.archive.org/web/20260819210335cs_/http://cdn2.editmysite.com/css/sites.css?buildTime=1763410843)
- [Weebly gallery stylesheet](https://web.archive.org/web/20260819210335cs_/http://cdn2.editmysite.com/css/old/fancybox.css?1763410843)
- [Weebly social stylesheet](https://web.archive.org/web/20260819210335cs_/http://cdn2.editmysite.com/css/social-icons.css?buildtime=1763410843)
- [Roboto font stylesheet](https://web.archive.org/web/20260819210335cs_/http://cdn2.editmysite.com/fonts/Roboto/font.css?2)

Check status, MIME type and body. A Wayback error HTML response can look like a successful fetch by filename alone. Resolve `url(...)` and imports relative to each original stylesheet and check fonts, logos, and images separately. Record which assets load and which are missing. Archive toolbar styles belong to Wayback. If Coach Hill still has authorized access to the old Weebly account, ask him to export the site and provide any theme files, videos, or documents he owns. Weebly’s archive omits blog and store pages, so continue the results recovery even if there is a ZIP. Keep a recovered copy as evidence. The new public layout is independently styled. [Weebly backup documentation](https://www.weebly.com/app/help/us/en/topics/back-up-your-site)

### 4. Parse the evidence into cases for review

1. Use a real HTML parser to find `.blog-post` blocks and the body selector listed above. Collect pathname, numeric post ID where present, title, posted date, text lines, result tables, and attachment references. Split paragraphs, list items, table rows, and `<br>` breaks before extracting text. Exclude sidebar honors, comments, menus, widgets and archive toolbar. If expected blocks are missing on a page, record it for manual inspection.
2. Normalize whitespace, HTML entities and Unicode NFC. Support dashes, bullets, line breaks, mixed case, and smart apostrophes. Preserve raw extracted lines separately. Flag replacement characters such as `�`, odd mojibake, and partial tables. Compare good adjacent captures and never substitute a guessed name or placement.
3. Classify each unique post as `result`, `mixed`, `notice`, `resource`, or `unknown`. Split mixed posts into individual tournament records when there is evidence of distinct competitions. A schedule references prospective events and can become a discovery lead. Blog month and capture times remain metadata.
4. Deduplicate replicas by numeric ID and verified source permalink across homepage, archive and individual pages. Detect identical normalized content where a canonical ID is missing. For different posts about the same event, review dates, host, location, event level and award scope before merging. Keep each source reference. A shared venue, date of posting, or tournament title alone is insufficient.
5. Parse events and rows as suggestions. Preserve distinctions such as novice, championship, PF speaker awards, octafinalist, double octafinalist, finalist versus third place, ties, co-champions, and close-outs. Leave an unranked competitor’s placement null in the review copy. Use source order within events and never convert a parenthetical round record such as `7-1` into an award. Compare each public result with its source before approving the row.
6. For photo-only or PDF results, record the attachment and page number. Extract text or OCR locally, then compare every approved row against the image manually. Keep unavailable media and approval status in the coverage log. Ask the coach for original files if the archive supplies only a thumbnail or stale download link.
7. For conflicts, record each claim and source in `issues.csv`. Use tournament organizers’ published results for dates and official placements, and team posts for team commentary and context. Preserve a qualified source description when a discrepancy can be explained. Leave unresolved fields unpublished and mark the result partial when appropriate.
8. Ask Coach Hill or a school-designated reviewer to confirm the display policy and which material is reusable. Use team awards and approved event-level information as the default. Keep names/photos pending review out of the public data, browser search index, screenshots, and shared AI handoff. For a sourced placement with no approved entrant label, group anonymous placements when meaningful or show the confirmed team-level outcome.

Use this starter function in the extraction script. It is designed for the post structure observed in the 2026 replay and takes a saved HTML string, so it works without Internet access. Reuse its output in automated comparisons and the review queue. Older layouts that lack a post wrapper go to the manual queue or get a tested, layout-specific parser.

```js
import { load } from 'cheerio';

export function readWeeblyPosts(html, sourceId) {
  const $ = load(html);
  const posts = [];
  const issues = [];

  function clean(value) {
    return value.normalize('NFC').replace(/[\u200B\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim();
  }

  for (const element of $('.blog-post').toArray()) {
    const post = $(element);
    const titleElement = post.find('.blog-title').first();
    const id = post.attr('id')?.match(/^blog-post-(\d+)$/u)?.[1] ?? null;
    const title = clean(titleElement.text());
    const href = titleElement.find('a[href]').first().attr('href') ?? null;
    const postedText = clean(post.find('.date-text').first().text());
    const body = post.find('.blog-content').first();
    const attachmentHrefs = body.find('a[href], img[src]').toArray().map((node) => {
      return $(node).attr('href') ?? $(node).attr('src');
    }).filter(Boolean);

    const text = body.clone();
    text.find('script, style, iframe, noscript, button').remove();
    text.find('br').replaceWith('\n');
    text.find('h2, h3, h4, div, p, li, tr').append('\n');
    text.find('td, th').append(' | ');
    const lines = text.text().split(/\r?\n/u).map(clean).filter(Boolean);

    if (!title || !body.length || !lines.length || lines.some((line) => line.includes('\uFFFD'))) {
      issues.push({ sourceId, id, type: 'needs-manual-reading' });
    }
    posts.push({ sourceId, id, title, href, postedText, lines, attachmentHrefs });
  }

  if (!posts.length) {
    issues.push({ sourceId, type: 'no-blog-posts-found' });
  }
  return { posts, issues };
}
```

Record the raw `href` and resolve it separately. Unwrap Wayback prefixes before resolving paths, retain the original landing URL, strip fragment-only/comment anchors from the canonical post key, and accept only the legacy host when adding URLs to the site crawl. Send external results/attachment links through a source-review list. The starter captures link candidates from a post body. A link extension, an embed, or a thumbnail by itself does not establish that a file is a valid results attachment. Keep extracted `lines` private until reviewed. Add synthetic tests for heading boundaries, same-day posts, missing wrappers, table cells, and character corruption.

### 5. Hand off coverage without overstating completeness

Produce `migration/inventory/issues.csv` and `migration/inventory/coverage.md`. The issues sheet should include `issueId,sourceIds,recordId,year,issueType,claim,status,nextSource`. Report, by year, discovered URLs; readable primary or alternate sources; unique result posts found; tournament records extracted, verified and approved; and unresolved items. Include date ranges and evidence status. Give particular attention to the sparse 2016, 2017 and 2026 periods. A completed recovery means each discovered item has a documented disposition and reproducible lineage, including items that could not be recovered.
