# Node.js 24 operation and validation

Prepared 14 November 2026, from repository commit
`0d05d4046d6cbdcd2504bac8af3c8354fd9513fd`.

## Runtime and dependencies

App Engine and the example configuration use `nodejs24`; `.nvmrc` and
`package.json` select Node.js 24. Google lists support until 30 April 2028.
Node.js 24 uses Ubuntu 24.04 on App Engine, rather than Node.js 20's Ubuntu 22.04.
See [Google's schedule](https://docs.cloud.google.com/appengine/docs/standard/lifecycle/support-schedule).

| Dependency | Previous lock | New lock |
| --- | --- | --- |
| Express | 4.22.1 | 4.22.3 |
| Socket.IO server | 4.8.3 | 4.8.4 |
| OpenAI | 4.104.0 | 4.104.0 |
| cors | 2.8.5 | 2.8.6 |
| dotenv | 16.3.1 | 16.6.1 |

The browser CDN and development test client use Socket.IO 4.8.4. The OpenAI
SDK remains on major 4. Both games start with the built-in collection.
Optional live writing uses a fixed model and a shared budget.
No Express 5 or SDK major migration is included. The original audit reported
eight vulnerable production package entries; the refreshed full and production
lockfile audits reported zero. Audits are snapshots, not complete security audits.

Root ESM imports and checked first-party APIs did not require a Node.js 24
rewrite. No native installation script/platform restriction was found in the
reviewed root production lockfile. Node.js 24's TLS/OpenSSL changes still need
real-cloud validation; a local HTTP mock cannot prove managed TLS behavior.
See [Node's migration notes](https://nodejs.org/en/blog/migrations/v22-to-v24).
The separate `Sisyphus/package.json` is not used by the root API deployment.

## Local validation

```bash
nvm install
nvm use
npm ci --engine-strict
npm run check
npm test
npm audit --omit=dev --audit-level=high
```

Tests exercise the actual HTTP server and SDK with a local fake AI upstream;
they do not make paid calls. Coverage includes health/CORS, both AI routes,
malformed requests/responses, upstream failures, and square/hex multiplayer
across polling and WebSockets. They also run the deployment smoke script
against the local fake upstream.

Malformed `poemSoFar` input previously caused an uncaught rejection before the
handler's try/catch and terminated Node. Requests now validate array/string
shape, bounds and line number before use, returning 400 without invoking the
SDK. AI phrase results require three nonempty strings. Poem themes reject
empty/oversized values. Root health now includes the Node version and
`GAE_VERSION`, allowing deployment checks to identify the served revision.

## Deployment pipeline

1. PRs run a clean install, syntax checks, tests and a production dependency audit.
2. Main pushes that affect the default service and manual runs validate, then
   authenticate using the existing `GCP_SA_KEY` secret. Static edits publish
   through Pages. The two other services have separate workflows.
3. Save the current traffic allocation and deploy a candidate with no traffic.
   Only live deployments pass a dedicated API credential to the candidate.
4. Check runtime, health, CORS, input validation and the expected mode.
   Exercise both poetry routes and square and hex multiplayer over polling.
5. Verify traffic was not changed by another operation, then promote the
   tested version. Recheck the production endpoint's version and multiplayer.
6. Restore the saved traffic allocation if promotion or production verification
   fails. Preserve previous versions for rollback; do not delete them during
   the rollout.

PRs, collection-only deployments and post-promotion checks make no paid
requests. Activation and explicit `test_live` checks make at most two,
one per game. Other live releases check mode, storage and multiplayer
without paying for new text. Verify a
collection-only candidate with the following command.

```bash
BASE_URL=https://YOUR-CANDIDATE-URL EXPECTED_VERSION=YOUR-VERSION EXPECT_OFFLINE=1 \
  node scripts/smoke-live.js
```

### Optional live writing

The status check is free. Only reveal the opt-in controls if the service
reports `livePoetry: true` and `poetryBudget: "shared-v1"`. Built-in
writing remains available even if the check fails.

1. The one-time keyless deployment in PR #10 had a 20-minute window to create the private
   `poetry/budget-v1.json` object in the default App Engine bucket. It
   conditionally created and overwrote the empty record and verified the
   result. Keep this object private and outside deletion policies. Live
   deployments cannot initialize it. If lost, recover the previous balance
   before activating paid generation again.
2. Set an enforced monthly limit of USD 2 on both the dedicated OpenAI
   project and its server key. Keep project spend alerts at USD 0.50 and
   USD 1. Verify the project's model access, the
   account's recharge setting and the [standard prices](https://developers.openai.com/api/docs/pricing).
   Store a project key with Chat Completions write access in the Actions
   secret `POETRY_OPENAI_API_KEY`. Never put credentials in source or Pages.
3. Set `POETRY_MODE: live` in a reviewed change and deploy. The activation candidate
   must open the existing record, reserve budget and return valid results
   on both routes. Post-promotion checks validate the version and mode
   without additional usage.
4. To turn live writing off, run the workflow with `collection_only`.
   Set the Actions variable `POETRY_DISABLED=1` to keep subsequent releases
   offline. For an immediate stop across all retained versions, disable the
   dedicated key at OpenAI. Changing a repository secret alone does not
   change running instances.

Both games share a USD 2.00 cap per UTC calendar month with a server log
warning at USD 0.50. The rolling limits are 48 attempts per minute and 1,200 per
24 hours across the site, and 600 per hour per public IP. Players on the same
connection share the hourly allowance. A standard Sisyphus ascent uses eight
requests. Carrying a line saves one, and trying new branches may use more.
The monthly cap takes precedence over all three request limits. Only keyed hashes
and timestamps are retained in the last 24 hours of attempts, pruned on
the next reservation. The record excludes raw IPs, themes and poem text.
Conditional writes serialize spending across instances and restarts. Missing
or invalid records, timeouts and uncertain writes block paid generation.

The existing v1 ledger now holds up to 1,200 attempts within 64 KiB.
Roll back only to a build that supports the current ledger size and monthly
total. Older builds will pause generation above their limits. Preserve the
record and its monthly total during rollback.

The estimate uses standard `gpt-6-luna` short-context pricing at USD 0.10
per million input tokens and USD 0.50 per million output tokens. It counts
each serialized UTF-8 byte as one input token plus 512 for framing, and
reserves all 256 possible output tokens. Inputs are limited to 4,096 bytes.
Reservations include failures, disconnects and retries initiated by users.
Recheck rates and the reservation formula before any model or pricing change.
The server budget covers this integration only. Provider limits can lag
usage and do not cover hosting charges.

## Website checks

The API root returns JSON; it does not serve the HTML frontend. The frontend is
published separately by GitHub Pages. Check `https://ignasz.uk` and the Caesar
Poem, Sisyphus, Probability and Game of Life pages after the Pages deployment.
Verify images/video/PDF links, console/network errors, mobile layout and game
controls. Select a theme, exercise guessing and replay, then try both settings
in Sisyphus and reload midway through a poem. In two browsers/devices, create/join a room and verify synchronized
moves, readiness, simulation and disconnect handling. Also check continuous
placement, reinforcement windows, finite/endless matches and long sessions.

Game of Life uses the production API outside local host checks. Point any
multiplayer preview at its intended backend using a permitted origin. Keep
the production origin list restricted.

## Remaining operational limitations

- Rooms and simulation coordinators are in-memory Maps. Automatic scaling or
  restarts can lose a room or route players to different instances. A broadcast
  adapter alone does not persist the custom game state. This upgrade preserves
  the existing scaling configuration; do not interpret a short smoke test as
  proof of cross-instance reliability.
- App Engine Standard does not support WebSockets. Polling is tested for the
  cloud rollout; local WebSocket success alone is insufficient. See
  [Google's environment comparison](https://docs.cloud.google.com/appengine/docs/the-appengine-environments)
  and [Socket.IO scaling](https://socket.io/docs/v4/using-multiple-nodes/).
- The server still needs broader Socket.IO input validation, request abuse/rate
  protection, and deliberate retry/timeout policies. CORS is not authentication.
  Long-session recovery is not implemented: disconnecting removes the room.
- Monitor F1 memory/CPU, 5xx, AI latency/quota and polling disconnects. Node 22+
  changed stream buffering and Node 24 changed TLS defaults; workload behavior
  matters beyond installation compatibility.
- Old `node_modules` files are tracked in Git despite `.gitignore`. `npm ci`
  replaces them and `.gcloudignore` excludes them from uploads. Do not stage
  those generated changes; remove tracked dependencies in a separate cleanup.
- Retained candidate versions with `min_idle_instances: 1` can incur cost.
  Clean up only once the rollout is verified and the rollback window is over.
