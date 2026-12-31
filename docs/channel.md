# Channel preparation

The deployed desk is private. The standalone check in this branch can inspect a publisher's permissions. It cannot grant permissions, enable publishing or send a test post. It runs only when invoked. The desk, Dot and CI do not invoke it with real credentials.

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

Run `node scripts/check-channel.js` with Node 24.2+ in that environment. No packages are needed. The script calls only [getMe](https://core.telegram.org/bots/api#getme), [getChat](https://core.telegram.org/bots/api#getchat) and [getChatMember](https://core.telegram.org/bots/api#getchatmember). No setup job is installed by this change.

| Result | Meaning |
| --- | --- |
| invalid-configuration | Check the four bindings before retrying. No request was made. |
| bot-mismatch / channel-mismatch | Stop and independently recheck the selected identities. |
| check-permissions | Check the admin role and switches. Missing required fields or an unexpected enabled right also block the check. |
| verification-unavailable | No reliable answer. Check token, membership and connectivity privately. |
| permissions-match | The permissions matched at check time. Nothing was posted or enabled. |

The result covers one channel. Review the bot's other memberships separately. Remove test privileges when finished. Do not infer publication approval from a successful check.

## Before any real post

The following delivery controls still need implementation and testing. Keep the release disabled until they pass.

- The Worker must authenticate the owner, pin a single destination and require explicit approval of the exact draft version in manual mode. Neither forwarded text nor browser input can set a destination. Start with no automatic sends.
- Recheck pause, expiry, media reuse and the live Moscow clock at send time. Block all posts from midnight to 09:00. Respect the shortlist's daily cap, spacing and late-evening threshold against recorded deliveries. Re-evaluate overnight items in the morning.
- Reserve a stable event once in D1, even for simultaneous approvals or revisions. Record Telegram's message ID on success. Hold unknown outcomes for manual reconciliation. Never retry a channel post because a private confirmation failed.
- Test authorization, stale buttons, pause, clock boundaries, concurrent requests, crashes and ambiguous timeouts with fakes first. Separately authorize an end-to-end rehearsal in the private test channel. Check real text, permitted media, credits and fallback behavior.
- Before a production launch, obtain owner approval, pin the production identity independently, repeat the read-only check, and review one exact post and its destination before the first send. Keep automatic mode off until separately approved.
