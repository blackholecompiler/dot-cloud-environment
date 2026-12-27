# Session trial setup

This prototype uses the root path for both the dashboard and the form. It stores four possible labels, the previous receipt, a new randomly generated receipt and a UTC timestamp. It has no Telegram client or publishing controls.

## Continuous integration

The intended GitHub Actions workflow runs Node 24, installs locked dependencies on a disposable runner, tests signed requests, builds with Wrangler in dry-run mode and runs the migration against a temporary D1 emulator. No live database, deployment token or home computer is needed. CI cannot prove that Dot keeps an authenticated browser session.

## Isolated deployment

1. Use a disposable D1 database named `dot-session-trial`. Apply [the migration](../migrations/0001_trials.sql) in the D1 console. Use a fresh database for a new experiment.
2. In a trusted build environment run `npm ci --ignore-scripts`. Replace the all-zero ID in a private copy of `wrangler.jsonc` with that database's ID and keep the binding named `DB`. Leave preview URLs disabled. Deploy with Wrangler using that copy. The initial Worker returns 503 until configured.
3. Enable Cloudflare Access for the Worker deployment URL. Restrict its policy to the one owner identity. Check all routes and avoid bypass rules. Use a session window covering the planned trials.
4. Configure two Worker secrets outside Git. Set `ACCESS_ISSUER` to the exact team issuer such as `https://example.cloudflareaccess.com` without a trailing slash. Set `ACCESS_AUD` to the Access application's audience tag. Preserve these values during redeployments.
5. Check denial in a signed-out browser and confirm the dashboard loads only after sign-in. Follow [the session test](session-test.md). Leave the baseline empty until the owner signs in through Dot.

A 503 can indicate missing configuration or inaccessible storage. A 403 can indicate failed Access verification or a mismatched form origin. Inspect the access policy and binding before retrying. Never paste an assertion, session cookie or credentials into a chat, issue or log.

## Operating limits

This is a single sequence, not a multi-user database. The Access policy controls who can use it. The Worker verifies the signature, expiry, issuer and application audience on every request. Revocation must also be enforced at the Access gateway. If a valid session can still save D, the experiment failed. Avoid production credentials and data throughout.

References · [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) · [Wrangler local bindings](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy)
