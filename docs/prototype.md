# Session trial setup

This prototype uses the root path for both the dashboard and the form. It stores four possible labels, the previous receipt, a new randomly generated receipt and a UTC timestamp. It has no Telegram client or publishing controls.

## Continuous integration

The GitHub Actions workflow runs Node 24, installs locked dependencies on a disposable runner, tests signed requests, builds with Wrangler in dry-run mode and runs the migration against a temporary D1 emulator. No live database, deployment token or home computer is needed. CI cannot prove that Dot keeps an authenticated browser session.

## No-card trial (default)

The standalone entry point is [src/page.js](../src/page.js). Run it as a module Worker with a D1 binding named `DB`. Apply [the trial schema](../migrations/0001_trials.sql) and [the pairing schema](../migrations/0002_pairing.sql) first. Disable preview URLs. The database ID in the repository is a placeholder for CI.

1. Open the Worker in the browser to test. The pairing page shows a browser ID derived from an opaque, host-only session cookie. Do not copy cookies. Compare the ID directly with the intended browser before approval.
2. In the trial database's Cloudflare D1 console, replace the placeholder below with the verified 64-character lowercase hex ID. Never paste other SQL supplied by a browser or external source. There is only one approval slot. An existing approval blocks another insertion.
3. Select **Check access** in the same browser. Record A only in Dot. Run [the scheduled checks](session-test.md) before the cookie and approval expire. Each lasts up to 48 hours from its own creation.
4. To revoke access, remove the approval row in the D1 console. Verify that the browser returns to the pairing screen. Do not approve another browser during the test.

```sql
INSERT INTO paired_browser (slot, fingerprint) VALUES (1, 'VERIFIED_BROWSER_ID');
```

Revoke with the following separate command.

```sql
DELETE FROM paired_browser WHERE slot = 1;
```

The pairing page is public. Unapproved clients cannot view records or submit trials. The Worker has no public approval endpoint. A browser ID cannot be submitted as a session cookie to gain access. This experiment is for synthetic records only.

## GitHub Actions deployment

The [workflow](../.github/workflows/worker.yml) builds and tests pull requests. After checks pass, relevant changes on the original repository's main branch deploy the pairing Worker. Manual dispatch from main also deploys. No Cloudflare Git build trigger is required.

Use repository Actions secrets for the following values.

- `TRIAL_D1_ID` — UUID of the existing trial database with both migrations applied.
- `CLOUDFLARE_ACCOUNT_ID` — account that owns this Worker.
- `CLOUDFLARE_API_TOKEN` — Individual Workers Editor token restricted to `dot-session-trial`. Create it in the Worker's external CI/CD settings. Rotate this secret before the deployment credential expires if more deployments are needed.

The build generates an ignored Wrangler config. Schema migrations are separate from deployments. The Worker has no access to the build credential at runtime. Keep trial and production resources separate. Review workflow changes before merging to main.

## Optional Cloudflare Access deployment

Use `src/index.js` as the entry point instead of `src/page.js` for this alternative. The two authentication methods are separate. Check billing requirements before enabling Zero Trust.

1. Use a disposable D1 database named `dot-session-trial`. Apply [the migration](../migrations/0001_trials.sql) in the D1 console. Use a fresh database for a new experiment.
2. In a trusted build environment run `npm ci --ignore-scripts`. Replace the all-zero ID in a private copy of `wrangler.jsonc` with that database's ID and keep the binding named `DB`. Leave preview URLs disabled. Deploy with Wrangler using that copy. The initial Worker returns 503 until configured.
3. Enable Cloudflare Access for the Worker deployment URL. Restrict its policy to the one owner identity. Check all routes and avoid bypass rules. Use a session window covering the planned trials.
4. Configure two Worker secrets outside Git. Set `ACCESS_ISSUER` to the exact team issuer such as `https://example.cloudflareaccess.com` without a trailing slash. Set `ACCESS_AUD` to the Access application's audience tag. Preserve these values during redeployments.
5. Check denial in a signed-out browser and confirm the dashboard loads only after sign-in. Follow [the session test](session-test.md). Leave the baseline empty until the owner signs in through Dot.

A 503 can indicate missing configuration or inaccessible storage. A 403 can indicate failed Access verification or a mismatched form origin. Inspect the access policy and binding before retrying. Never paste an assertion, session cookie or credentials into a chat, issue or log.

## Operating limits

This is a single sequence, not a multi-user database. For the optional Access variant, the Access policy controls who can use it. The Worker verifies the signature, expiry, issuer and application audience on every request. Revocation must also be enforced at the Access gateway. If a valid session can still save D, the experiment failed. Avoid production credentials and data throughout.

References · [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) · [Wrangler local bindings](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy)
