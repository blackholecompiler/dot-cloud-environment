# Channel preparation

The deployed desk is private. The standalone check in this branch can inspect a publisher's permissions. It cannot grant permissions, enable publishing or send a test post. It runs only when invoked. The proposed publisher also calls the same read-only checks before each send. Dot and CI receive no real Telegram credentials for publishing.

For the reviewed production profile, follow the [one-channel launch checklist](launch.md). The separate bindings below are an alternative. Choose one configuration method.

## Rehearse privately first

1. Keep the pilot bot out of channels. Replace any exposed token through [BotFather](https://core.telegram.org/bots/features#botfather) and verify the private webhook and owner commands after rotation. Never put tokens in chat with an editor or in Git.
2. Use a separate publishing bot and an empty private test channel. Confirm the bot and numeric destination independently. Set only **Post Messages** in Telegram. Telegram [implies basic chat management](https://core.telegram.org/bots/api#chatmemberadministrator) with an admin right and bundles additional capabilities with posting. Keep editing, deletion, stories, invitations, promotions and direct messages off.
3. For an authorized check inject these values as private environment bindings in a trusted, isolated setup job. Pin the reviewed script revision. Keep request tracing, shell tracing and URL logging off. Do not use a pull request job for credentials.

| Name | Expected value |
| --- | --- |
| PUBLISHER_TOKEN | Fresh token for the dedicated publisher |
| PUBLISHER_BOT_ID | Independently confirmed positive decimal bot ID |
| PUBLISHER_CHANNEL_ID | Independently confirmed negative decimal channel ID |
| PUBLISHER_CHANNEL_TITLE | Exact expected title as a second check |

Run `node scripts/check-channel.js` with Node 24.2+ in that environment. No packages are needed. The script calls only [getMe](https://core.telegram.org/bots/api#getme), [getWebhookInfo](https://core.telegram.org/bots/api#getwebhookinfo), [getChat](https://core.telegram.org/bots/api#getchat) and [getChatMember](https://core.telegram.org/bots/api#getchatmember). No setup job is installed by this change.

| Result | Meaning |
| --- | --- |
| invalid-configuration | Check the four bindings before retrying. No request was made. |
| bot-mismatch / channel-mismatch | Stop and independently recheck the selected identities. |
| webhook-attached | Inspect the old webhook before repurposing the bot. This check never replaces or removes a webhook. |
| check-permissions | Check the admin role and switches. Missing required fields or an unexpected enabled right also block the check. |
| verification-unavailable | No reliable answer. Check token, membership and connectivity privately. |
| permissions-match | The permissions matched at check time. Nothing was posted or enabled. |

The result covers one channel. Review the bot's other memberships separately. Remove test privileges when finished. Do not infer publication approval from a successful check.

## One-time sandbox check

Use a private sandbox only. Put four lines in the temporary Actions secret `CURIO_SANDBOX_CHECK`. Use the intended bot @username, exact channel title, [private message link](https://core.telegram.org/api/links#message-links) copied from that channel, and the publisher token. An invite link cannot identify a post. The script derives the [Bot API channel ID](https://core.telegram.org/api/bots/ids) locally. It never follows the link or prints IDs or tokens.

After the owner authorizes the check, point `setup/curio-sandbox-check` at the reviewed commit. Only the four read methods above are permitted. No database or Cloudflare credentials are needed. A public username on the channel blocks the check. Remove the temporary secret after the attempt. A pass never enables delivery. For production, pin the numeric IDs independently as described above.

## Private rehearsal

For a private channel only, use one encrypted Worker secret named `CURIO_MANUAL_SANDBOX` with the same four lines as the check. The single-line alternative uses vertical bars as separators. Set it directly on the Worker after migration 0007 and deployment. Use the same verified inputs. This binding alone selects manual mode and blocks a public username on the channel. The owner can run /checkpublisher to repeat the read-only Telegram checks and /outbox to see the mode. Confirm the exact destination on every card. Remove this secret to end the rehearsal. Never combine it with separate publisher credentials, a mode, an automatic start or a trial window.

### Separate configuration

This branch is disabled by default. Keep the existing private webhook and owner bindings. Only after owner approval, apply [0007](../curio/migrations/0007_publications.sql) to the desk after 0006 and release the reviewed code. No scheduled task or editorial browser can approve delivery. Keep production and rehearsal data separate. Delivery locks are global within a database, including across destination changes.

- Without a rehearsal secret or `PUBLISH_MODE`, publishing stays off. Set `PUBLISH_MODE` to `preview` for owner-only rendering with no publisher credential. Open /today and choose a numbered /post command. This shows the full public copy and links in private. There is no publish button in preview mode.
- For a separately authorized private test, set the four private bindings above as Worker secrets for the dedicated publisher. Independently confirm the destination and check the publisher's previous webhook, especially after repurposing a bot. Keep its credentials away from the editor, logs and public repository. Set the private Worker binding `PUBLISH_MODE` to `manual` last. The limited collection trial binding disables this mode.
- In the owner's private desk open /today, then /post_ID_VERSION. Only a current shortlisted revision can produce a card. Check the destination title and numeric ID on the button, the full draft, sources and media rights. Tap Publish only if the exact post and destination are approved. Ignore the card to let it expire within ten minutes. /pause stops new sends and invalidates cards across /resume. A request already handed to Telegram cannot be recalled.
- A manual send checks identity, administrator rights, current shortlist, revision, review state, expiry, negative feedback, pause and Moscow time. The daily list is still a simulation. The actual delivery ledger enforces 09:00 through 23:59, at least 90 points from 22:00, a 45-minute gap and a maximum of 12 successful sends in a Moscow day. No night catch-up job runs.
- The [Telegram payload](https://core.telegram.org/bots/api#sendmessage) uses a bold headline and Russian source buttons. Checked image, video and audio URLs carry the full caption and credit. Shorten a caption over 1024 characters before another review. No silent truncation or second post. Telegram fetches remote files at delivery, so their contents may change. Check stable public URLs and reuse terms before approval.
- Open /outbox if a confirmation disappears. It shows the last eight attempts. A successful response must contain the pinned channel ID and a positive message ID. Only the private callback contains delivery status. A failed callback never retries the post.

## One private automatic test

Migration 0008 creates an empty sandbox_once table. Only after explicit authorization, a database operator can pin one private channel ID, publisher username, start, end (at most one day), highest existing lead ID and current control message number. Use the existing encrypted rehearsal binding. The dedicated test timer must also be installed. The current release job includes the test timer only during its bounded January 1, 2027 window. Remove the trigger after the test. The next release outside the window clears it.

If the dashboard is unavailable, the owner can send /testonce followed by the exact numeric private channel ID in the private bot chat during this window. This only confirms the fixed destination. The command creates the same single grant as the operator route and can never overwrite it. It cannot change a destination, start a timer or repeat a test.

Only new leads reviewed during the window can qualify. The same scoring, quiet hours, pause, spacing and delivery checks apply. The first reservation, even a failed or uncertain send, consumes the grant. After that or the deadline the private desk returns to manual. /pause cancels the test, even after /resume. Inspect /outbox before any further action. Revoke the grant by expiring it without changing historical delivery rows.

## Automatic operation

Automatic mode requires independent launch authorization with the intended destination, frequency and content scope. A private rehearsal does not enable this. The ordinary release and CI credentials do not activate posting.

1. Prepare the same verified publisher and destination bindings as in manual mode. Use a fresh `PUBLISH_FROM_UTC` secret in UTC with whole seconds, for example `2030-01-02T06:00:00Z`. Leads discovered or reviewed before this cutoff are excluded, including new edits to old leads. Set `PUBLISH_MODE` to `automatic` only with approval. Do not combine with the collection trial binding.
2. Configure the dedicated Cloudflare cron `*/5 6-20 * * *` only for an authorized rollout. This is a Worker check every five minutes during Moscow daytime. It never invokes Dot. The release job preserves daily schedules with the CURIO_DAILY_TIMERS repository variable set to on. Without the variable it only installs bounded trial schedules. Recheck triggers after every release.
3. The timer considers all current-day verified drafts, including those outside /today’s six highlights. At most one story can be sent per check. Pick the strongest available score of 80 or above, 90 from 22:00. Respect expiry, media deductions, current feedback and the same atomic locks, cap and spacing as manual mode. No minimum volume. Reviews remain optional. Watch /outbox for delivery outcomes and /pause to stop new dispatches.
4. Only the scheduled handler can initiate automatic delivery. In this mode a preview has no Publish button. A browser write alone never sends immediately, but the next timer can choose the saved draft. Keep research access scoped to the intended editor. Protect media URLs and check sources and permissions before assigning a verified score.

## Handling failures

The Worker reserves the event and lead in one conditional database write. Another approval cannot bypass an active reservation. An explicit Telegram rejection locks that story. A crash or uncertain response leaves a sending or unknown entry and blocks all deliveries. There is no automatic resend or unlock.

Pause and compare the channel history with the draft and recorded time. Preserve the records. A trusted operator must reconcile an unresolved attempt against the actual channel before any further posts. If the result cannot be established, leave it locked. A manual recovery interface is still pending. Remove the mode binding to disable delivery independently of /pause.

Before enabling a real channel, rehearse one separately approved post in an empty private channel and verify full text, media, links, credit and the recorded receipt. Repeat the identity and permission checks on the real destination. Require separate owner approval for that change. Never treat a successful rehearsal as consent to publish.
