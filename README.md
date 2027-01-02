# Curio

An English-language editor for a Russian-language Telegram channel serving people who use AI tools. A surprise quota reset can be as newsworthy as a research breakthrough. Quiet days can stay quiet.

**Status** · The [editorial pilot](docs/curio.md) collects release and research leads and saves Russian drafts. Live collection defaults to off. GitHub Actions tests the separate editorial Worker and deploys it only from the dedicated release branch. The session experiment retains its main-branch deployment. [Private Telegram controls](docs/telegram.md) are implemented but disabled by default. A time-limited collection trial is available on the release branch. Research runs separately in the paired browser. Channel publishing defaults to off.

Use the [private chat guide](docs/telegram.md) for forwarding, draft review, optional feedback on drafts and missed stories, reconsideration requests and pause controls. See [Dot’s review instructions](dot/curio.md) for a sample batch.

## Editorial update

This branch introduces media bonuses, category windows, recent channel history in the brief and [private announcement uploads](docs/telegram.md#uploaded-announcement-images). Apply curio/migrations/0010_captures.sql before release. It adds a separate table for versioned screenshots. Existing ranked drafts retain their prior scoring until reviewed again. The release preserves the existing publication settings. CI uses synthetic drafts and simulated delivery.

## Daily selection preview

The private release includes an owner-only [/today shortlist](docs/telegram.md#daily-shortlist) and media-aware draft scoring. Eligible drafts offer a [private photo, video or audio preview](docs/telegram.md#private-media-previews) on request. The shortlist simulates Moscow posting times. Apply editorial migrations 0005 and 0006 before upgrading an older desk. The first collection trial has ended. Opening a preview never posts to a channel.

## Production readiness

See the [launch checklist](docs/launch.md) for staging one destination, checking permissions, preserving daily timers and excluding earlier leads. This branch changes no live configuration. The production profile starts in preview and needs independent approval to activate.

## Channel preparation

The desk supports a [manual and automatic publisher](docs/channel.md) with a separate bot, off by default. It requires migration 0007 and private configuration. Use the private rehearsal binding for owner-confirmed test posts only. Automatic mode considers all qualifying stories, with six highlights in /today and a ceiling of 12 sends per Moscow day. A manually approved video reached a private test channel. Migration 0008 adds owner-managed browser approvals and a separate, bounded single-post rehearsal. Automatic delivery depends on the deployment settings.

## Optional publisher feeds

This branch adds an opt-in [RSS registry](docs/curio.md#optional-publisher-feeds) for OpenAI News, Google DeepMind and Hugging Face. The default source list is unchanged. The handbook now covers date-only feeds, early access restrictions and the distinction between an optional demo and a story that depends on seeing the result.

## Owner health checks

This branch adds an owner-only /health report and optional [private alerts](docs/health.md). Apply migration 0009 before deploying this revision. The notifier has no deployment job, token or schedule in this repository. The tests use fake services. This change does not enable collection or publication.

## Next trial

Use the [draft-only trial checklist](docs/selection-trial.md) to verify collection, ranking, media previews and access. A release and a new trial window require separate setup. This branch starts neither.

## First experiment

Can a scheduled Dot task reopen a protected page, read yesterday’s test record and save a new one without help? Follow the [setup guide](docs/prototype.md), then run the [browser session experiment](docs/session-test.md) before connecting any Telegram credentials. The [test instructions for Dot](dot/session-test.md) use synthetic data.

## Project map

| File | Purpose |
| --- | --- |
| [Editorial handbook](editorial/handbook.md) | Decide what to cover, verify claims and write in Russian |
| [Selection exercises](editorial/cases.md) | Check judgment on ambiguous stories |
| [Source candidates](editorial/sources.md) | Combine targeted checks with open discovery |
| [Architecture](docs/architecture.md) | Separate research, publication, storage and feedback |
| [Contributor instructions](AGENTS.md) | Keep public changes separate from private operations |

## Planned rollout

1. Test browser access to a Cloudflare Worker with a disposable D1 database.
2. Evaluate coverage and draft quality in the isolated review desk.
3. Trial posts and feedback in an owner-only Telegram chat.
4. Enable one channel after checking retries, pause controls and recovery from expired sessions.

The design targets Cloudflare’s free tier and avoids routine delegation to Codex. Both cost and reliability need validation under real workloads.
