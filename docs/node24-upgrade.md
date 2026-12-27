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
SDK remains on major 4. Optional poetry uses a configurable Chat Completions model
and production uses the built-in collections, with paid generation off.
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
   Set `POETRY_ENABLED=0` and omit the provider key.
4. Check the runtime, health, CORS and input validation. Verify that both
   paid routes are disabled, then exercise square and hex multiplayer over polling.
5. Verify traffic was not changed by another operation, then promote the
   tested version. Recheck the production endpoint's version and multiplayer.
6. Restore the saved traffic allocation if promotion or production verification
   fails. Preserve previous versions for rollback; do not delete them during
   the rollout.

The normal release check uses no paid generation. The release fails if the
reported version, offline state, endpoint responses or multiplayer checks differ
from expectations.

```bash
BASE_URL=https://YOUR-CANDIDATE-URL EXPECTED_VERSION=YOUR-VERSION EXPECT_OFFLINE=1 \
  node scripts/smoke-live.js
```

### Optional live writing

Production pages omit the shared `poetry.js` client. The API also defaults to
off even if a key is present. Mock tests cover live writing without credentials.

To reintroduce paid writing in a future release, enable the service explicitly
with `POETRY_ENABLED=1` and pass `OPENAI_API_KEY` from the deployment secret.
Review `OPENAI_MODEL`, the available quota and the account budget first.
The defaults of 20 attempts per minute and 200 per rolling day are per process.
Restarts and multiple instances prevent these from guaranteeing a spending cap.
Configure them via `POETRY_CALLS_PER_MINUTE` and `POETRY_CALLS_PER_DAY`.

For an authorised paid release, replace `EXPECT_OFFLINE` with `RUN_AI=1` in the
candidate check. This makes two real requests. Require both to pass before
promotion and verify the new version after promotion without further paid calls.
Only then load `../poetry.js` with `defer` before each game's script and
update the collection-only asset test. Keep provider credentials server-side.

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
