# One-channel launch

## Before the switch

1. Confirm the private automatic test has a sent receipt and the matching post in the intended private channel. The check is over after one attempt. On a missing or ambiguous receipt, compare /outbox against Telegram before proceeding. Never force a retry. The private test is separate from launch approval.
2. Keep the existing private management bot, webhook and editorial database. Pause the desk after the trial. Preserve leads, preferences, ratings and publication records. Apply migration 0009 after 0008. Verify the approved editor and /health after release. The optional notifier is independent and can stay off.
3. Set the repository variable CURIO_DAILY_TIMERS to on for the authorized production release. Deploy the reviewed revision through the designated release branch. Confirm the two Cloudflare triggers below. This replaces the private rehearsal timer. The release does not install a Dot task, authorize collection, enable publishing or copy Telegram tokens to CI.

| Purpose | UTC timer | Moscow time |
| --- | --- | --- |
| Collection | `0,30 * * * *` | Every half hour |
| Delivery check | `*/5 6-20 * * *` | Every five minutes from 09:00 through 23:55 |

Keep the variable set for later releases. To deliberately remove the timers set it to off and release. A missing variable uses only the bounded legacy trial configuration. An unexpected value aborts the release. A timer alone cannot enable delivery.

## Connect in preview

1. In the management bot use /channelid and choose the intended channel. This uses Telegram's [channel picker](https://core.telegram.org/bots/api#keyboardbuttonrequestchat) and displays the returned title and ID privately. It does not save a destination, create a lead or grant membership. Verify the channel independently before configuring it.
2. Remove test privileges from the publishing bot. Grant it only Post Messages in the intended channel. Keep the management bot out of the channel. Remove the rehearsal binding and clear any previous start, mode and separate publisher bindings. Retain the management webhook settings.
3. In the Worker dashboard set one encrypted CURIO_CHANNEL secret containing four lines in this order. Use the publishing bot @username, exact channel title, numeric Telegram Bot API channel ID including the minus sign, and that bot's token. A single line separated by vertical bars is also accepted. Use only a rotated token kept outside chat and Git. Never combine this profile with the legacy individual settings.
4. Verify /outbox reports preview and /checkpublisher reports permissions-match. Compare the returned username, numeric destination and title. Nothing should have been sent. A profile alone cannot enable sending. The publisher checks the target and permissions again at delivery.

## Activate after owner authorization

- Confirm the exact channel, hours, editorial scope and automatic delivery with the owner. During the pause set PUBLISH_FROM_UTC to a fresh cutover time in whole UTC seconds, for example `2030-01-02T06:00:00Z`. Then set PUBLISH_MODE to automatic. Use private Worker secrets for runtime settings. Do not mix in the trial binding.
- Set COLLECT to on if systematic collection is authorized. NEWS_FEEDS is optional. Only activate [feeds](curio.md#optional-publisher-feeds) whose use has been cleared. Confirm /status, /outbox and /checkpublisher again. Resume the desk and start one independent hourly Dot schedule after the cutoff. Check the first new review in /health. Do not run competing schedules.
- Only leads first saved and reviewed at or after the cutoff can be selected automatically. Existing trial leads stay in history even after an edit. The service checks freshness, evidence flags, rating exclusions, destination and delivery state. Old receipts still count for deduplication, the daily cap and the 45-minute gap. The six highlights in /today are a simulation. All eligible stories can compete for delivery.
- A score of 80 is required until 22:00 Moscow time, then 90 until midnight. At most 12 posts per Moscow day. No minimum. A newly connected channel may remain quiet.

## Stop and recovery

Send /pause to block new dispatches and review submissions. A send in progress may finish. Stop the separate Dot schedule if needed. Set PUBLISH_MODE to off for a persistent publishing stop. Never delete reservations to clear a blockage. Compare the actual channel with /outbox before reconciling an uncertain receipt. To avoid a backlog on restart, set a fresh cutoff during the pause. Confirm the target again before resuming.
