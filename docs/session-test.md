# Can Dot return unattended?

**Question** · Can separate scheduled runs read and update the same protected test application without another login, user confirmation or delegation?

Use the [prototype setup guide](prototype.md) to prepare an isolated deployment.

## Setup

- Use an isolated Worker, disposable D1 database and synthetic records. Do not bind a bot secret, Telegram destination or production database.
- Approve the intended browser through D1 or use the optional Access deployment. Check that unauthenticated visits, including alternate deployment URLs, cannot read or write records. The public pairing page exposes no trial records.
- Display the last saved label, server-generated receipt and a form for a new label and previous receipt. Generate a fresh receipt on the server. Require the previous receipt to match the latest saved record for a new write. These receipts are test data, never credentials.
- Enforce a unique label per experiment. Return the original receipt on retry of the same submission. Reject conflicting data for a reused label.
- Record server timestamps in UTC. Keep access logs and test results private.

## Trials

| Trial | Action | Evidence |
| --- | --- | --- |
| Baseline | Owner approves Dot’s cloud browser. Save label A with an empty previous receipt. | One row A and a server receipt |
| Short gap | Schedule a separate run for B after 15 minutes. Give it the dashboard address and label, without A’s receipt. | B contains A’s receipt, no intervention |
| Long gap | Run C the next day within the configured access window. | C contains B’s receipt, no intervention |
| Duplicate | Replay C with the same input. | Original receipt, still three rows |
| Revocation | Revoke access and verify denial before attempting D. | No row D, explicit blocked result |

Use the [scheduled task template](../dot/session-test.md) for B and C. Check server records and task activity independently. A completed task with no matching database entry fails the test.

## Decision

Proceed to the private trial only if both scheduled writes succeed unaided, replay leaves one record per label and revoked access blocks writes. This demonstrates continuity for the tested interval only. If a run fails, distinguish lost browser state, expired authorization, a confirmation prompt and an application error. Keep production disconnected while resolving the failure.
