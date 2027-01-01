# Curio · draft pilot

This is a separate Worker and database. The [owner chat](telegram.md) is disabled without private bindings. It has no channel delivery route. The existing session experiment stays independent. The repository workflow tests Curio on disposable infrastructure. The original trial deploys separately from main. Curio deploys only from the dedicated release branch.

## What to try

- **/** is the English review desk. Add an HTTPS link and title, inspect sources, hold a claim for verification, skip it or save a draft with a reason, event key and evidence. Moving a draft to hold or skip clears its copy. Media stays a reference in the desk. A checked sample can be previewed on request in the private chat.
- **/brief** shows ten records at a time, recent draft keys, source coverage, the revision of the bundled handbook and a batch form. See the [editor instructions](../dot/curio.md). Check the first page again after a save because records move between tabs.
- A draft needs a supported emoji, bold headline, post text and a separate primary URL. The interface and editorial reasons stay in English. Russian is the default for reader-facing posts. The desk also accepts an English draft. The desk checks structure. Dot is responsible for facts, originality, matching related events, timeliness, language and editorial judgment. An editor can still assign different keys to the same event.
- A URL is deduplicated after removing fragments and common campaign parameters. A changed story at an identical URL needs editorial review. This version does not detect edits to an existing page. Avoid links containing secrets, signed downloads or personal identifiers.
- A unique event key prevents concurrent drafts for the same event. Each decision carries a handbook hash and a version. Stale submissions roll back the batch. Identical retries return the saved result. Empty checks with the same revision share a receipt within each trial hour. Outside the trial they share one receipt per revision.

## Daily selection preview

Apply [0005](../curio/migrations/0005_selection.sql) and [0006](../curio/migrations/0006_collectors.sql) in order on the editorial database **before** deploying this branch over the first trial. The changes add empty tables and an index. No existing draft, source or rating is rewritten. The previous Worker can ignore the additions.

Each verified candidate can include the [handbook rank object](../editorial/handbook.md#shortlist). The Worker validates its shape and calculates points. The Worker stores references and metadata. Telegram retrieves a sample only on an explicit private preview command. The Worker does not verify rights or fetch the file. Check the original terms before any reuse. Edit or remove rank when changing a draft, especially the media, deadline or evidence. The score is attached to one version in the same transaction as the decision.

See [the private command guide](telegram.md#daily-shortlist) for replay semantics. Scheduled collection is unchanged. No Telegram token or extra cron job is required.

## Source registry

The fixed [collector registry](../curio/sources.js) accepts no input URLs from editors. The pilot stores metadata only. It never follows redirects or downloads linked papers, assets, forwarded pages or media. Source checks record attempt time, last success, latest outcome and new count. Failed sources retain prior leads and last success. Refresh is rate limited across editors using D1.

| Source | Scope per check | Minimum interval | Access and limits |
| --- | --- | --- | --- |
| [Ollama](https://github.com/ollama/ollama/releases), [OpenCode](https://github.com/anomalyco/opencode/releases) and [ComfyUI](https://github.com/Comfy-Org/ComfyUI/releases) | Up to five recent releases each, excluding drafts and prereleases | 30 minutes per repository | [Public Releases API](https://docs.github.com/en/rest/releases/releases#list-releases) · [API terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#h-api-terms) |
| arXiv cs.AI | Ten most recent submissions, title, first submission date and abstract page link | Six hours | [Atom API](https://info.arxiv.org/help/api/user-manual.html) · [metadata terms](https://info.arxiv.org/help/api/tou.html) |

### Optional publisher feeds

The private setting `NEWS_FEEDS` accepts a comma-separated subset of these IDs. Leave it unset to keep the original four sources. Unrecognized entries cannot cause requests. Enabling collection remains a separate choice. Timed collection trials retain the original registry. Confirm access and reuse terms for each publisher before activating its feed.

| ID | Publisher RSS | Accepted story paths |
| --- | --- | --- |
| `openai` | [OpenAI News](https://openai.com/news/rss.xml) | openai.com/index/ |
| `deepmind` | [Google DeepMind](https://deepmind.google/blog/rss.xml) | deepmind.google/blog/ |
| `huggingface` | [Hugging Face Blog](https://huggingface.co/blog/feed.xml) | huggingface.co/blog/ |

Each enabled feed has a one-hour cooldown and its own provider wait. Checks read at most 2 MiB per feed and examine the first 15 items. At most four distinct links from the previous 48 hours per feed enter the inbox per check. A burst can exceed this sample. The collector records the headline, normalized HTTPS URL and RSS date. It does not retrieve the article, follow redirects or grant rights to any text or media. A malformed response must be corrected before its validator can replace the last successful one. Verify the actual event time separately.

The arXiv reader drops empty XML category elements before using HTMLRewriter. This preserves the publication date even when arXiv puts category tags first. Malformed metadata, HTML, excessive sizes and API errors have separate failure labels. No response bodies are stored.

For a successful import with an ETag, the collector saves the validator alongside the imported links and uses If-None-Match on later requests to the same source. A valid 304 records a successful check with zero additions. Anonymous requests can still count against GitHub limits. See [GitHub conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).

GitHub checks share a delay when a response indicates an exhausted quota, a 429, or a 403 with a usable retry hint. The collector also honors 503 responses with Retry-After. It uses the later of the provider deadline and a progressive wait of 30 minutes to four hours. The provider deadline can extend that wait. A plain 403 stays an isolated failure. A successful response with no quota remaining saves its metadata before the wait. The next eligible check follows the regular schedule. arXiv has its own delay. Check [GitHub's rate-limit guidance](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit).

This is a sample. Releases outside the window and research between polls can be missed. Respect the shared arXiv request limit across any other clients. Keep community sites and social networks as manual discovery leads until access and reuse rules are reviewed. A failure is a gap in coverage. Never infer a quiet day from a failed check.

## Isolated setup for a future owner-approved trial

1. Use a separate empty D1 database. Apply [the desk schema](../curio/migrations/0001_desk.sql), [private controls](../curio/migrations/0002_private.sql), [selection feedback](../curio/migrations/0003_decisions.sql), [trial monitoring](../curio/migrations/0004_trial.sql), [shortlist metadata](../curio/migrations/0005_selection.sql) and [collector state](../curio/migrations/0006_collectors.sql) there in order. Use a private copy of [the config](../curio/wrangler.jsonc) with the actual binding, an isolated HTTPS hostname and permission scoped to this Worker. Do not reuse the session trial deployment token. The template disables workers.dev and previews and has no cron trigger.
2. Serve the Worker with collection off. Compare the 64-character browser ID with the intended editor. Approve only that ID in the new database with a short expiry. An unapproved cookie lasts 48 hours. After approval, reload in the same browser to retain it for the grant (up to 365 days). Reloading never extends the database expiry. Private Telegram commands can authorize or revoke a browser. Revocation blocks subsequent requests. Never paste the cookie or give Dot database access.
3. Use synthetic leads first. Test replay, concurrent edits, expiry and revocation. Check that the pairing page reveals no leads, and a submitted stale form returns 403. Revoke by expiring the matching editors row. Before storing private preferences or connecting a bot, separately review access lifetime, recovery, storage retention and audit needs.
4. After confirming source access, set the private variable `COLLECT` to `on` for one manual collection. Verify real response sizes, rate limits, fields, source timestamps and relevance. The scheduled handler remains dormant without a configured trigger. A time-limited trial uses separate release settings. A scheduled collector and a scheduled Dot review are separate decisions.

## Release

The Curio release workflow runs on a push to `deploy/curio-desk` in the original repository. Advance that branch only to a reviewed commit with passing checks. The job tests again, binds the existing database by UUID, enables the workers.dev address and leaves preview URLs disabled. Apply the schema in the dashboard before the first release. No D1 administration token is needed in CI.

Set `CURIO_D1_ID`, the shared `CLOUDFLARE_ACCOUNT_ID` and a short-lived `CURIO_DEPLOY_TOKEN` scoped to the individual curio-desk Worker in GitHub Actions secrets. Never reuse trial credentials. Keep owner and webhook settings on the Worker. Renew the scoped deployment credential only when a release needs it.

## CI

GitHub Actions runs the existing trial suite, both Wrangler dry builds, Worker tests with intercepted source responses, and a mobile Chrome pass backed by disposable D1. No live feed, owner account, Cloudflare credential or local installation is required for verification.

## Limited load trial

Apply the editorial migrations through 0006 first. Only the dedicated release job can supply the two date-specific UTC cron expressions. The scheduled handler also checks the full UTC date and rejects stale slots. Outside the window, the next release clears the expressions. Without that cleanup the expressions recur annually but the expired handler returns before touching D1 or fetching sources.

Each half-hour slot records its claim and the source outcomes. Paused slots do no fetching. If a scheduled invocation stops unexpectedly, the unfinished claim remains visible. A feed on cooldown has no new result in that slot. A source outage does not imply a quiet news day. The trial leaves manual collection off.

Use /trial for slot counts and saved batches, /sources for the latest source results, and /pause to suspend collection and review submissions. Pausing does not cancel external scheduled tasks. Empty reviews count once per UTC hour during the trial. A batch is an editorial submission, not proof of an independent scheduled run. Compare the scheduler history with the receipts and Cloudflare metrics. Do not copy private results into this repository.
