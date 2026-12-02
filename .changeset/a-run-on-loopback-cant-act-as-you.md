---
"@flow-state-dev/node": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/devtool": patch
"@flow-state-dev/core": patch
---

A process on the same machine can't act as the person who started a single-operator app (FIX-2882).

- **`operatorCredential({ userId, orgId })` in `@flow-state-dev/node`.** Spread its result into `createFlowState`: it returns `resolvePrincipal` and a `devtool` block. A caller with `Authorization: Bearer <credential>` is the operator. A missing or wrong bearer gets 401. The credential is minted at each start and kept only in the server's memory. The schedule tick passes with `CRON_SECRET` (one is made for the process when it is unset) as a scheduler user, never as the operator.
- **`devtool.bearerToken` takes the credential object** (`OperatorCredential`, exported from `@flow-state-dev/engine/host`). `fsdev dev` never writes it into a page. It prints the App and DevTool links with `#fsd-token=<credential>` after the address and opens that link. The page keeps the credential for that tab, so open the link again for a new tab or after a restart. A plain string token still works as before and is still written into the page.
- **`fsdev dev` and `serve()` refuse to serve a flow that doesn't resolve callers through the credential's resolver.** This is checked at start and on every request against the live registry, so a flow registered later is refused with 500. With a credential declared, the debug routes need it too.
- **A launcher can get the credential over IPC.** Start `fsdev dev` with an IPC channel and `FSDEV_DEV_CREDENTIAL_CHANNEL=ipc`, and it sends `{ fsdevOperatorCredential }` on that channel. The banner then prints the links without the credential, since the launcher pipes the banner into its own output. The credential is never put in a child's environment.
- **The DevTool reads `#fsd-token=` first**, then its tab copy, then the page global. The tab copy is kept per app (the page's `<base href>` path), so apps a proxy serves on one origin never read each other's. It removes the fragment from the address bar, and its trace links carry the credential on.
- `OPERATOR_CREDENTIAL_FRAGMENT` (`"fsd-token"`) is exported from `@flow-state-dev/core/types`.
- **The schedule tick's resolver, for any host that refuses unknown callers.** `createSchedulerPrincipalResolver({ orgId, userId? })` in `@flow-state-dev/engine` takes `CRON_SECRET` on the scheduled source as the scheduler (default user `"scheduler"`), refuses a tick without it (401), and returns `null` on every other source, so the host's own resolver answers there. It reads `CRON_SECRET` once, when built. `ensureCronSecret()` makes one for the process when it is unset, and returns it.
- **`createBearerSecretPrincipalResolver` takes `message` and `requireBearer`.** `message` replaces the refusal's text. `requireBearer: true` refuses a request with no bearer (401) instead of returning `null`. Both default to the old behaviour.
- `createOperatorCredentialGuard(credential)` and `operatorCredentialOf(devtoolConfig)` are exported from `@flow-state-dev/engine/host`: the per-request guard `serve()` runs for an operator credential, and the narrowing from `devtool.bearerToken` to the credential.
- A loopback bind is not a trust boundary: any process on the machine can reach it. The bind guard's check doesn't cover this yet.

Docs: packages/node/README.md (`operatorCredential`); reference/authentication.md and reference/cli.md (the link, `devtool.bearerToken` taking a minted credential, the debug routes behind it); concepts/serving-flows.md (loopback is not a trust boundary).
