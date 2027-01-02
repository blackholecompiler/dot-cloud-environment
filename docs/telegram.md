# Curio in a private Telegram chat

The private chat is the owner's everyday interface. Controls, feedback labels and summaries are in English. News posts can be in Russian. Dot uses the paired browser at `/brief`. The two interfaces share a separate editorial D1 database. The original session trial has no Telegram route.

## Editor access

Send /pair followed by a space and the complete 64-character ID from the intended browser directly in the owner chat. Compare the ID on the confirmation card with that browser. Never paste a cookie. Confirm 7 or 365 days within ten minutes, then reload /brief there. Pending buttons are single use. A replacement grant resets the expiry. The browser can read private preferences and edit drafts that may later publish in automatic mode.

Use /browsers to see the active prefixes, Moscow expiry dates and individual revoke commands. Revoke a lost browser before approving its replacement. /pause stops publication and review separately. A browser can discard its cookie early. Never treat a server grant as proof that the browser retained it.

## Optional publisher on this branch

Owner controls are private. The [publisher](channel.md) requires migration 0007 before this branch is deployed, even with delivery disabled. /outbox shows mode and receipts. Only a direct owner command from /today can open a post preview. Manual mode requires a separate confirmation button. In automatic mode previews are read-only and the timer selects from the full eligible pool. Private commands cannot enable publishing. /pause suspends delivery too.

## A first pass

1. Send `/start` in the private chat. Forward a public post, paste a public HTTPS link, or forward a short text excerpt. Curio queues the first usable HTTPS link, a public channel permalink if available, or a text lead. It never follows the submitted URL. Include a short description with a bare link to make review easier. Avoid private conversations, credentials, signed downloads and personal information.
2. Use `/watch 7d Local AI on Mac` to set a temporary interest. Choose `30d` for a month of 30 days or omit the duration for a persistent interest. Up to 12 topics can be active. `/interests` lists removal commands. Expiry hides a topic. It does not erase the database row.
3. At the next editorial pass Dot sees the incoming leads, active topics and recent ratings. Text-only leads require independent source verification. The Worker does not invoke Dot. An editorial pass must be run separately.
4. Send `/drafts` and tap a numbered command to see a draft. The evidence and optional demo are links. Rate the subject, flag the writing or mark a duplicate. Leaving it alone has no effect. Tap **Clear ratings** to clear that version. A fresh edit gets a fresh set of buttons. /drafts shows current ratings. A preview marks the selections saved when it opened with ✓. Tap **My ratings** for the latest saved choices in a dialog without casting a vote. Tap the numbered draft command to refresh the checkmarks. The original message stays unchanged because the webhook replies once per tap and the Worker has no bot token. **Rewrite** requests polish and never changes the draft status. Ratings are context for future selection. No model is trained.
5. Check `/missed` for holds and skips, `/profile` for current preferences, `/stats` for ratings across versions, `/health` for [review and delivery health](health.md), `/status` for the queue and `/sources` for coverage. Send `/pause` to block new collection and review submissions. Reading, feedback and incoming leads remain available. Already running work can finish. `/resume` reopens the desk. Neither command can enable Telegram publishing.

Use /trial during the limited trial to check automatic source checks, incomplete slots and saved editorial batches. Each source row counts successful requests, failed requests, provider waits and the number of new leads. Normal intervals between checks count in none of these. A partial slot can contain successful imports. Use /sources for the last actual attempt and any provider wait in UTC. A wait time is the earliest permitted retry, not a scheduled wake-up.

## Missed stories

Open /missed for one held or skipped item at a time. Use the numbered links to navigate. A review headline takes priority. Older bare links use the decision summary. The original link and a separate evidence link appear when available. New private replies can be copied and forwarded. Earlier protected messages stay protected.

- **Good decision** endorses the hold or skip. **Worth posting** flags a missed angle. Either replaces the previous judgment for this version.
- **Explain · Copy** copies an item-specific command. Paste it, add a space and up to 300 characters of explanation, then send. A note can stand alone. Forwarded commands never change feedback.
- **Reconsider** adds the item to the paired editor’s next pass. It leaves the decision intact and starts no work. **Clear feedback and request** removes the vote, explanation and request for this version. Reopen /missed to refresh the card.
- /profile includes two recent selection examples. /examples shows the history four at a time. The brief shows eight recent examples and up to ten outstanding requests. A new review retires the request. Earlier feedback remains as history in D1. No response is neutral. Decisions and feedback are private. Never paste examples into a public issue or search.

For an existing installation, apply the missing migrations in order through [0006_collectors.sql](../curio/migrations/0006_collectors.sql) before deploying this version. No backfill is required.

## Deployment boundary

The route is off in the repository configuration. No bot token, private identifier, webhook credential, deployment or schedule is included. Only enable after approving a separate Curio deployment. Use a dedicated test bot without channel privileges. Rotate any credentials previously disclosed in chat. Check its current webhook before replacing anything. A bot can have an existing consumer that relies on polling.

- Follow the [isolated setup](curio.md) and apply all six Curio migrations in order. Never bind the session trial database. Keep one owner per database.
- Store two private bindings on the new Worker. `TG_OWNER_ID` is the positive decimal Telegram user ID of the owner, which must also match the private chat. `TG_WEBHOOK_SECRET` is an independent random value, 32–256 characters from the Bot API's allowed alphabet. Keep both out of Git, logs and chat. Anyone with the webhook secret could impersonate Telegram. Disable the route and rotate it if exposed.
- Use the bot token only in a trusted setup environment to [register the webhook](https://core.telegram.org/bots/api#setwebhook) at the Worker HTTPS path `/telegram`. Supply the matching secret_token, allowed_updates of message and callback_query, and max_connections of 1 for the pilot. Do not discard pending updates. Disable access by removing the private bindings and unregistering the webhook. Check for an existing integration first.
- This build uses [Bot API replies in the webhook response](https://core.telegram.org/bots/api#making-requests-when-getting-updates). Telegram receives a single private message, media reply or callback acknowledgement. The Worker never holds the private bot token. Webhook replies cannot report delivery. Optional channel sends use a separate publisher credential. If a reply is lost, check state with a fresh command.
- D1 records a handled update number with its mutation. Retries within the three-day retention window return an empty acknowledgement. Cleanup runs on subsequent owner updates. Leads contain a normalized link and up to 480 characters of descriptive text. No raw update bodies, private sender IDs, media downloads or bot tokens are stored. Text-only forwards use a hash of the excerpt for deduplication. Repeated links stay in the original queue state.
- The paired browser can see saved leads, the active watchlist and the most recent 12 ratings on current drafts. Keep all of this private. The authenticated webhook and the browser cookie have separate permissions. Disable the pairing when the review is over.

## One-time pilot setup with GitHub Actions

Use a disposable bot reserved for this experiment, with no channel permissions, polling client or existing webhook. Confirm the editor database is empty before the first pairing. The setup job is separate from tests and releases. It only runs on a push to the designated setup branch in the original repository.

- Put a fresh private pairing code and the disposable token on separate lines in the temporary Actions secret `CURIO_BOT_SETUP`. The code is the prefix `curio_` followed by 24 random lowercase hex characters. Treat it as private. Never commit either value.
- Send only `/start <code>` as a direct message in the intended private bot chat. The setup expects exactly one pending message sent within the last hour. It reads without advancing the update offset.
- After review and successful tests, point `setup/curio-private-bot` at that exact commit once. The job checks the bot, pending proof, webhook status and Worker bindings before writing. It uses the Curio deployment credential for Cloudflare. The only Worker secrets created are the owner ID and a fresh webhook secret. Keep the token out of the Worker.
- Remove the temporary setup secret after the attempt. Verify the bot reply privately. In case of failure inspect the reported stage before any retry. The job can leave the two bindings configured if registration fails. It refuses to overwrite an existing setup. The status check cannot detect an idle polling consumer or prove receipt of a reply.
- Use synthetic content for a trial with a previously shared credential. Replace that credential before private data or broader privileges are involved.

## Verification

The CI suite uses fabricated updates, intercepted outbound traffic and disposable D1. Before relying on the live bot, verify an owner command, a denied second account, a forwarded example, a test draft, changed and cleared ratings, pause and recovery. No part of this test requires channel access.


## Private media previews

Open /today or a draft. When a sample qualifies, tap the /media_ID_VERSION command for a photo, video or audio reply in the same private chat. A changed draft directs you back to its current text. Use /draft_ID for the full text, source, sample link, reuse terms and feedback even if the file fails to load. Only the private owner can request the preview. Forwarded commands cannot trigger one. The protected media reply includes a credit and the same versioned buttons. If the post exceeds the caption budget, it shows the headline or a short reference to the full draft.

Dot supplies the direct URL and checked metadata under the [handbook rules](../editorial/handbook.md#shortlist). The Worker checks structure and conservative limits for [Telegram URL delivery](https://core.telegram.org/bots/api#sending-files). Telegram retrieves the URL, so never use confidential media or links requiring credentials. Direct file availability, MIME type, actual size, image dimensions, permission and credit are editorial checks. These can change after review. Curio cannot observe delivery failures through webhook replies. Use the existing text preview and original link if Telegram cannot load the file.

These are requested previews only. No extra bot token, scheduled pushes, media cache or public channel is involved. Before rollout, check one permitted sample of each type in an isolated owner chat with a disposable bot. CI uses synthetic references and validates only the reply payloads.

## Daily shortlist

Send /today in the owner chat. Open a /draft_ID link to see the text, source, score, media reference and available reuse terms. Older or unscored versions stay accessible in /drafts. Skip and Duplicate remove the current version from consideration. Rewrite and missing feedback are neutral. Clear ratings to undo a vote.

This is a best-of preview recomputed on request for drafts reviewed since midnight in Moscow (UTC+3). Times are hypothetical, can be in the past or future and may change as better stories arrive. This command does not enqueue messages. Automatic delivery, when activated separately, has a daily limit of 12. Pausing hides simulated times. This preview keeps no historical record of sends or pauses.

- Choose at most six stories scoring at least 80. Ties favor the latest review, then higher ID. Never fill unused places with weaker stories.
- Exclude future events and enforce the [category deadlines](../editorial/handbook.md#shortlist). Older unclassified revisions keep their original 24-hour limit. Respect earlier deadlines at the simulated time. A story may leave the list as it ages.
- Replay from 09:00 MSK, at least 45 minutes apart. At each opportunity prefer the highest-scoring available candidate. From 22:00 only scores of 90 or higher fit. Midnight ends the day. No night exceptions.
- Reserve includes scored candidates below threshold or without a suitable slot. Unranked includes drafts with no ranking for the current version. Excluded counts expired, future or blocked ranked drafts. Open /missed for holds and skips.

## Private channel setup

Use /channelid to choose a channel for a private ID lookup. The button requests the channel name and ID only. This never selects a publishing destination. Use /checkpublisher to verify an operator-configured destination without a post. Compare all details with /outbox before the [production switch](launch.md).

## Uploaded announcement images

The paired desk accepts a single screenshot draft at a time. Use the private Drafts page to view the actual crop. The owner chat shows a caption-only preview for uploads. Remote media previews continue to work in Telegram. Eligible uploads go directly to the configured publisher as photos. No public image host or new management token is needed.
