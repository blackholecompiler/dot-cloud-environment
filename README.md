# dot-cloud-environment

A Russian-language Telegram news editor for people who use AI tools. A surprise quota reset can be as newsworthy as a research breakthrough. Quiet days can stay quiet.

**Status** · Worker prototype for testing browser sessions. GitHub Actions checks the code and deploys the isolated trial from main. Telegram publishing and scheduled research are still planned.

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
2. Trial posts and feedback in an owner-only Telegram chat.
3. Enable one channel after checking retries, pause controls and recovery from expired sessions.

The design targets Cloudflare’s free tier and avoids routine delegation to Codex. Both cost and reliability need validation under real workloads.
