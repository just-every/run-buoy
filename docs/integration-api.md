# Version 1 integration API

The installed origin serves the machine-readable OpenAPI document at
`/api/buoy/v1/openapi.json`. It describes account snapshots and outbound
health-change webhooks. Events, contacts, users, metrics, tasks, plans,
opportunities, timeline entries and custom objects remain unfinished under API-001.

An owner signs in and sends a same-origin JSON `POST /api/buoy/v1/tokens` with
`label` (1 to 100 characters; omitted labels use "Integration credential"),
`scopes` (an explicit nonempty selection of `accounts.read` and `accounts.write`),
`accountIds` (1 to 50 explicit native IDs, including intended new IDs), or
`accountScope: "all"` with no `accountIds` to grant existing and future accounts,
`requestsPerMinute` (1 to 600), and `expiresDays` (1 to 365).
Only the owner can issue or revoke tokens. Omitting `accountScope` keeps the
explicit-ID model. An all-accounts grant still requires each operation scope;
it never grants a missing write permission.
Account scopes include the account's billing and support snapshots; issue them
only to a trusted server authorized to receive that complete account document.
The token is returned once; only its hash is stored. Keep it in server secret
storage. Do not embed it in a browser or forward an untrusted customer's input
without authorization. Browser Origin and Fetch Metadata are refused; no CORS
access is enabled. Agent and source-intake credentials grant no integration scope.

Send the returned token in the Authorization header using the Bearer scheme.
`GET /api/buoy/v1/accounts?limit=10` returns `items` and `next`; pass `next` as
`after` for the next page. Ordering is lexical by native account ID. Pages read
current data rather than a frozen export. `GET /api/buoy/v1/accounts/{id}` returns
one granted account. Ungranted IDs return 403 without checking their existence.

`POST /api/buoy/v1/accounts` creates one snapshot in the documented Account shape.
`PUT /api/buoy/v1/accounts/{id}` replaces it and requires the current `revision`
from a read. Stale revisions return 409. Native validation, the 500-account
installation ceiling and erasure fences also apply. The account write, revision,
opaque account audit and successful replay receipt commit together. Audit actor
identifies the integration credential; no raw token or request body is logged.
Existing native consumers refresh through the issuing owner's approved path.
These account snapshots are manual evidence, never a provider verification.

`billing.failedPayment` and `subscription` are optional. A write that omits them
keeps the recorded values, so an older client cannot erase them. A failed payment
stays only with the same invoice `reference`. Send `null` to remove either one.
[Carry billing evidence](/docs/agents#carry-billing-evidence) shows a full example.

Both writes require `Idempotency-Key` (1 to 128 letters, numbers, dots, underscores
or hyphens). A key is local to one token and binds the method, path and canonical
JSON request. Concurrent identical requests return the same ID and revision;
a different request with that key returns 409. Failed validation reserves no key.
Successful receipts remain for the life of the account and token; account erasure
removes them, revokes grants naming that account and removes its ID from those
grants. The native erasure fence prevents recreation even with a fresh grant. A replay returns
the original write reference, not a fresh account snapshot. Consumer refresh may
be retried after interruption without repeating the account write or its audit.

Every authenticated request, including refused requests and replays, consumes
one reservation in that token's fixed UTC-minute window. Over-limit requests
return 429 and `Retry-After` in whole seconds, plus `RateLimit-Limit` and
`RateLimit-Reset`. Reservations commit atomically. The current and previous minute
are retained per token. An installation permits at most 50 active tokens.
Expiry, revocation and the issuing owner's active role and identity version are
checked on every request and fenced in each write transaction. An owner's role
or identity version change invalidates existing tokens.

An owner-session `GET /api/buoy/v1/tokens` lists every credential with its label,
operation scopes, account scope, rate, expiry, issuer, creation and last use.
The list returns neither secrets nor hashes. Earlier credentials whose creation
instant was not recorded show `createdAt: null`. `expiringSoon` flags active
credentials in their final 14 days. `stoppedReason` is `revocation`, `expiry`,
`issuer_change` or `account_erasure`; active credentials return null. Account
erasure removes the erased ID from named grants while preserving the stop reason.
Open **Audit** to review the owner-only **Integration credentials** panel. It
shows every credential, including expired and stopped credentials, with readable
operation and account scopes, rate limits, issuer, creation, last use, expiry
warnings and stop reasons. Unknown creation times display as Unknown rather than
an inferred date. Named grants withdrawn before account erasure remain labelled
Revoked by owner; grants withdrawn by erasure show Account erased, and the erased
account ID is removed. Administrators and other staff cannot read this inventory.

Revoke with a same-origin owner-session `DELETE /api/buoy/v1/tokens/{id}`.
Integration tokens, rate reservations and replay receipts are excluded from
installation archives: restore cannot reinstate integration authority. Existing
product data and opaque audit history retain their normal custody.

CT approved the account foundation with riders on 26 October 2026. Owner-only
issuance remains the interim. Admin authority bounded by current record and
commercial-field rules, event attribution and the remaining record kinds are
unfinished. API-001 remains partial.

Migrated account reads can include `migrationHealth`, a read-only incumbent observation described by the response schema. Account write bodies use the separate `AccountWrite` schema: omit `migrationHealth` when editing a returned account. Writes preserve existing source custody and reject attempts to supply or replace it.

## Health-change webhooks

In a local development installation, open **Audit → Health change webhooks** and
add an endpoint. Select up to 50 existing accounts and supply a signing secret
of 32–256 printable ASCII characters
without spaces. Use a randomly generated secret and configure the same value
in the receiver. Use an HTTP receiver on `127.0.0.1` at a different port from
Buoy, and enter the receiver path in the URL. Credentials, query strings,
fragments and redirects are refused. The endpoint path and secret are stored
encrypted. The inventory displays the endpoint origin only. Hosted installations
refuse new subscriptions and skip delivery pending the separate CT ruling.

An owner session can use the same management door directly. Send a same-origin
JSON `POST /api/buoy/v1/health-webhooks` with `label`, `endpoint`, `signingSecret`
and `accountIds`. `GET /api/buoy/v1/health-webhooks` returns subscriptions and
the latest 100 attempts across them. `DELETE /api/buoy/v1/health-webhooks/{id}`
stops the subscription. Account integration tokens do not grant these rights.

Publish a weighted health scorecard, then change an input or band threshold.
The first published result establishes a baseline. A change in the numeric
score, including to or from unknown, or in the band queues a `health.changed`
event for each subscription that selects the account. The event contains the
native account ID, calculation time and previous and current scores and bands.

The receiver gets an `application/json` POST with `Buoy-Event-Id`,
`Buoy-Timestamp` (Unix seconds) and `Buoy-Signature`. Compute the signature
over the UTF-8 bytes of `<timestamp>.<event-id>.` followed by the exact request
body bytes. Use HMAC-SHA256 with the signing secret and lowercase hex output
prefixed with `v1=`. Check the timestamp against your replay window, compare
signatures in constant time and deduplicate by event ID before applying an
event. A retry preserves the event ID and body and signs again with a fresh
timestamp.

An HTTP 2xx completes delivery. The hourly scheduler processes up to 10 due
deliveries per run. In local development, use **Process due deliveries** in
Audit to run the same dispatch without waiting for cron. Failures are retried
up to three times, due after 1, 2 and 4 hours respectively. Audit shows
attempt time, outcome, HTTP status when
available and the next retry when one is due. Stopping a subscription cancels
future attempts. Account erasure clears its delivery history and account scope,
and removes subscriptions dedicated to that account. The account deletion
API receipt lists the origins of receivers that may retain copies. Installation
archives exclude subscriptions, queued deliveries and attempts. Other event
types and hosted acceptance remain open under API-001.
