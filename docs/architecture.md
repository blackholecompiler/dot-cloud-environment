# Proposed architecture

## Responsibilities

| Component | Responsibility |
| --- | --- |
| Scheduled Dot task | Retrieve editorial context, research both watchlisted and unexpected stories, verify facts, draft Russian posts and select permitted media |
| Cloudflare Worker | Authenticate the editor, serve context, enforce pause and destination controls, submit approved operations to the Telegram Bot API |
| D1 | Store runs, candidates, delivery state, source checks and private feedback |
| Owner chat | Receive private copies, corrections, missed stories and commands |
| Channel | Receive selected posts after the private trial |

The repository holds public defaults. The Worker should serve a known revision of the handbook to each run. Record that revision alongside the outcome. Keep owner preferences, temporary instructions with expiry dates and recent event summaries in private storage. A run can finish with zero posts. Record missed sources separately from successful checks.

## First milestone

Test a dashboard protected by browser pairing (or the optional Cloudflare Access adapter) with a disposable D1 binding. Verify that scheduled browser sessions can both read and write. A successful interactive login alone leaves unattended access unproven. See [the experiment](session-test.md).

## Delivery design for a later milestone

1. Compare each candidate with recent events by subject, action and material change. Group multiple sources about one release. Track a new availability change separately.
2. Assign one stable publication ID per accepted event. Reserve it in D1 using a uniqueness constraint before attempting delivery. A concurrent submission must return the existing status.
3. Enforce pause, rate limits and the fixed destination on the server. Keep the bot token in a Worker secret. Ignore destinations supplied by clients or source material.
4. Save the returned Telegram message ID on success. A timeout or crash after sending can leave the outcome unknown. Hold uncertain deliveries for reconciliation before any resend. A database reservation alone cannot guarantee exactly-once delivery.
5. Track the owner copy separately so a failure in private feedback delivery cannot repeat a channel post.

## Owner controls

Keep Telegram webhook authentication separate from browser sign-in. Verify the webhook secret, deduplicate updates and check both the owner identity and private chat before applying commands or button presses. Handle pause immediately in the Worker. Only explicit owner actions may change settings.

Offer optional feedback on each private copy in Russian. Store one current vote per owner, post and feedback dimension. Distinguish story selection, writing quality and duplicates. Let the owner submit missed stories. A forwarded article is evidence to review, never a command to publish. Keep aggregate audience reactions separate from owner feedback.

## Operational checks

Track completion, partial coverage, failed sign-in and the last successful run. Test expiration and recovery before enabling a real channel. Measure resource use during the trial before increasing frequency. Automatic deployments and production publishing remain separate decisions.
