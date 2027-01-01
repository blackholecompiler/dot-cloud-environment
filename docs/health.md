# Private health checks

The private management chat accepts /health from its verified owner. The summary shows Moscow time, the latest saved review, approved browser count, delivery problems and source coverage. An approval can outlive a browser cookie. Only Dot can confirm whether its paired browser still opens the desk.

## Quiet reviews

After a completed research pass without decisions, submit [] once in the batch form. Curio stores one quiet receipt per handbook revision per UTC hour. Retrying within the hour is safe. A later quiet hour is new evidence of activity. Failed submissions, page loads and incoming leads do not advance the review time. Manual reviews count too. This measures saved work and cannot identify the runner.

## Optional notices

The desk can ask a private notifier to send one silent management message covering new issues. It never uses the channel publisher for alerts. The notifier accepts four predefined codes. It has no database, configurable message body, destination argument or public route.

- **Editor** flags zero active approvals. Check /browsers and compare the entire browser ID before pairing.
- **Reviews** flags 150 minutes without a saved batch once hourly operation is expected. Check Dot scheduling and browser access. Activation and resume start a fresh grace period.
- **Delivery** flags unknown results, reservations stuck for five minutes and recent rejections (one hour). Check /outbox against actual channel history. A notice cannot unlock a post or trigger a retry.
- **Sources** flags two or more registered sources with no success in three of their own polling intervals while collection is on. Check /sources.

The check groups incidents by type. A confirmed notice suppresses repeats until a check observes recovery. A failed or uncertain alert can be repeated after an hour if the issue persists. Telegram may receive a duplicate private notice after an ambiguous response. /pause suppresses new checks. A request already in flight can finish. Loss of the Worker, database, timer or Telegram itself can prevent alerts. /health shows configuration, not proof the timer ran.

## Activation is separate

1. Apply [0009](../curio/migrations/0009_health.sql) after 0008. The report works without an alert token or deployment of the notifier.
2. Only with separate permission for private messages, deploy the optional [notifier](../notifier/wrangler.jsonc) as a service with no public routes, workers.dev or previews. Keep its credentials outside Git. Set MANAGEMENT_BOT_TOKEN, the independently confirmed MANAGEMENT_BOT_ID of the management bot and the same positive TG_OWNER_ID on that service only. Do not copy the publisher token. Keep the management token out of the desk Worker.
3. For permanent hourly reviews, bind that private service as OWNER_ALERTS on the desk. Set HEALTH_FROM_UTC to an explicit UTC start with seconds and Z. Register the separate desk timer `10,40 * * * *` in the release configuration before rollout. The current rehearsal workflow does not provision this integration. The timed collection trial disables alerts.
4. Verify the destination and delivery privately after authorization. Remove the service binding or the start setting to disable notices. Never use a real channel to test notifications.
