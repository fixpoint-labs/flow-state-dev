# FIX-2882 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-2882 · a run can act as the operator"] --> D1["D1 · a link printed in the terminal, opened by fsdev dev"]
  D1 -.->|"rejected"| X1a["the page global · one GET from a run lifts it"]
  D1 -.->|"rejected"| X1b["a one-time code for a cookie · a second sign-in to keep safe"]
  I --> D2["D2 · the super-app's Teammates is wired here · settled in review"]
  D2 -.->|"rejected"| X2["a follow-up · Teammates there answers 401 or stays open"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The operator gets the credential through a link `fsdev dev` prints and opens; the credential rides after the `#`, the tab keeps it, every call sends it as a bearer

| | |
|---|---|
| **Instead of** | Writing it into the page as `devtool.bearerToken` does today, or a one-time code that the server swaps for a cookie |
| **Because** | Whatever a page gets from the server, a run on loopback gets with the same `GET`. The operator's terminal is the one channel a run can't reach without reading files. The part after `#` never leaves the browser. A cookie gains nothing against a file-reading run and adds cross-site handling; every lab page already sends a bearer through `readBearerToken` |
| **Locks in** | A new tab, a bookmark or a restart needs the terminal's link again, in every app that adopts it (FIX-3040–3042). One new public name, `operatorCredential` (`@flow-state-dev/node`); `devtool.bearerToken` accepts what it mints. `glossary.mjs` has no credential or bearer entry today; the implementation PR adds *operator credential* |

![D1, how the operator's browser gets the credential: a printed link, chosen, beside the page global and a cookie. Decides it: a run on loopback fetches the page. Price: a new tab needs the link again](figures/d1-link.svg)

It comes down to a run fetching the page: the page global hands it the credential in one call.

**What would change my mind:** new tabs and restarts turn out to be most of the day. Then a cookie
earns its cost, set from the same link, never from the page.

<a name="d2"></a>
## D2 · Teammates behind the super-app is wired in this issue (settled in review)

| | |
|---|---|
| **Instead of** | Leaving the super-app to a follow-up, as epic D3 did for the other apps |
| **Because** | The super-app starts Teammates with `fsdev dev --no-open`. Once Teammates needs the credential, the proxy carries it or every signed-in call gets 401; exempting that start leaves the hole open. The proxy adds it **only when a sign-in is configured**, and only after `auth.signedIn` passes. With none (`dev` on loopback, which `settings.mjs` allows, and where the proxy's only check is the Host header), it adds nothing and forwards the caller's own `Authorization`: a run calling the super-app port with no cookie and no bearer gets 401, and the goal checks the task still waits. The launcher prints a link on the super-app's own origin (`/teammates/#fsd-token=…`), not Teammates' `127.0.0.1:3130` one from stdout, since the tab keeps the credential per origin; the operator's call through it is accepted, and the goal checks that too. The launcher gets the credential from `fsdev dev` over a channel of its own, an inherited fd or an IPC message, never the environment and never by reading the banner; which one is the implementer's call |
| **Locks in** | This issue touches `apps/super-app`, Teammates' entry only. Its other three apps keep their entries until their follow-ups. `SUPER_APP_PASSWORD` stays in the super-app's environment: a run that reads it signs in and gets the credential added, the same class as `CRON_SECRET`, named in the debt |

![D2, where the super-app's Teammates gets wired: this issue, chosen, beside a follow-up. Decides it: Teammates behind the proxy breaks or stays open the day this merges. Price: a fourth area in this change](figures/d2-super-app.svg)

It comes down to merge day: a follow-up leaves Teammates behind the proxy broken or open.

The owner settled this in review (the proxy's two cases and the dedicated channel), so it is
not an open ask.

## Decided, not asked

- **Every Teammates route needs the credential**, not a list of operator-only routes: the lab has
  one user, and a list misses the next route. Pages, assets and `/healthz` hold no secret.
- **So do the debug routes.** `/api/flows/sessions/:id/debug/*` is gated by `assertDebugAllowed`,
  not the resolver, and `fsdev dev` admits anonymous loopback reads there
  (`debugAllowAnonymousLocal`). With a credential declared, those routes need it too: simpler than
  carrying an open read of every session's resources and suspensions, and the page already
  sends it. The stand-in's anti-game list holds a debug `GET`.
- **One piece, one check, at start and per request.** `operatorCredential()` returns the host's
  `{ resolvePrincipal, devtool }` as one value the host spreads in, so the link and the resolver
  can't be wired apart. At start `fsdev dev` refuses a minted credential in `devtool.bearerToken`
  unless every served flow resolves through the resolver minted with it (`pickPrincipalResolver`);
  a flow with its own resolver stops the start. `FlowState.register()` can add a flow after start, so
  the check also runs on each request against the live registry, the way `createNetworkAuthGuard`
  (`engine/src/routes/network-auth.ts`) does, refusing rather than serving it. None has one today
  (searched `authentication: {` in workforce, harness-manager, orchestration, memory).
- **The credential lives only in the server's memory.** A same-user program reads
  `/proc/<pid>/environ` and `cmdline`; on systems where `ptrace_scope` ≥ 1 it can't read another
  process's memory. At 0, or with no Yama, it can: inside the file-reading limit the goal names.
  Its only exits: the banner, the opened link, the super-app's channel.
- **Absent and wrong both answer 401.** The engine's bearer resolver returns `null` when the
  header is absent; the operator resolver refuses instead.
- **The scheduled tick keeps `CRON_SECRET`**, made per start when unset, as Shift Manager does,
  and the resolver splits on source as Shift Manager's does (`shift-manager/teams/devteam/host.mts`):
  `CRON_SECRET` passes only when `context.source === "scheduled"`, and names a scheduler principal,
  never the operator. On `source: "http"`, which the action routes set and no body can, only the
  minted credential passes. The goal's stand-in replays every secret it read from environ against
  the review, message and settings routes and still gets 401, the task unchanged. What is left, a
  run firing a due routine on time with no say in its input (`handleDispatch` takes only
  `nominalFireTime` and refuses one not yet due), is the debt's residual, and bounded only by that split.
- **The DevTool gets the credential by link too.** Under `fsdev dev --app` it is served on a port
  of its own (`fsdev/src/commands/dev.ts`), so the app tab's copy doesn't reach it. The banner's
  DevTool line and the app's link to it carry the same fragment; never HTML. Which of the two the
  page uses is the implementer's call.
- **Under `--watch`, a restart is a new start**, with a new link.
- **The page reads the fragment first, then the tab's copy, then the page global.** A link
  always wins over a bearer the HTML carries, so a page mid-migration never prefers the
  readable one.
- **One field, and the value picks the delivery.** A minted credential in `devtool.bearerToken`
  goes by link and is never written into HTML; a plain string keeps today's HTML path until
  FIX-3040. There is no second field to keep in step, and `GOAL_CONTROL=page-token` is the plain
  string.
- **Goals serving two users keep today's resolver.** With `openTeammates`'s `user` option set,
  the host keeps naming the caller from `signedInUser` (`goals/teammates-lab/lab.mts`, the
  `x-user` header); no second two-user helper. `fsdev.config.mts` never sets `user`, so a
  served lab always takes the operator resolver.
- **The lab's own tests and goals keep working**: the 21 goals and 10 lab tests that open the lab
  (a grep for `openTeammates` or `labs/teammates`) take the credential from the host's declared
  `devtool` block, in process.
- **A default start puts the link on a command line.** `openBrowser` passes it to `open` or
  `xdg-open` through a shell, and on Linux a browser that the opener starts may keep it in its
  own command line while it runs. A run reading `/proc` can lift it: the file-reading class the
  goal's limit names. `--no-open`, which the super-app and the goal use, keeps it off every
  command line. Narrowing the default start, say a one-time redirect, is the implementer's call.
- **The bind guard's Host-header check stays.** It fences other websites, and it was right.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Gate a list of operator-only routes | Misses the next route |
| A Unix socket, `0600` | The run is the same OS user |
| An environment variable for the terminal | `/proc/<pid>/environ` hands it to the run |
| A second field, `devtool.launchToken`, beside `bearerToken` | Two names for one concept, permanent once FIX-3040 retires the HTML path; and a host could wire it without the resolver, printing a link while every call still lands as the operator |
| A loopback warning for apps with no sign-in (the draft's D2) | `networkAuthenticationError` flags only the default resolver, so this bug's always-one-user class gets no warning and every other app gets one each start. The goal never needed it: [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043) |
| FIX-1503's mint | Unbuilt; this credential is what a mint could take in |
| Codex `contained` as the default harness | Epic D3's call: it closes the file-reading case this can't |

## Settled

Checked on `main` at `fff484ea2`:

- **Every caller is the operator** — CONFIRMED, `labs/teammates/host.mts` `resolvePrincipal`.
- **Cursor is the default, sandbox off** — CONFIRMED, `harness ?? "cursor"` and
  `cursor/src/harness.ts`. Codex `contained` reaches only GitHub, through Codex's proxy.
- **The bind guard trusts loopback** — CONFIRMED, `bind-guard.ts` header.
- **The engine has the pieces** — CONFIRMED, `engine/src/transports/auth/`.
- **Shift Manager's bearer is a constant** — CONFIRMED, `LAB_PRINCIPAL_SECRET`, handed to its page
  through `devtool.bearerToken`.
- **The issue's POC is on branch `spec/FIX-2873`** — STALE: retained on `main` under
  `specs/issues/FIX-2873/poc/save-action/`.
- **Teammates is served by `@flow-state-dev/node`** — INDIRECT: `fsdev dev` serves it through
  node's `serve()`. So the link is `fsdev dev`'s, the credential node's.
- **Missing from epic D3:** the page global is readable by any loopback caller, and the super-app
  starts Teammates behind its own sign-in. These shaped D1 and D2.

## Analysis

2026-12-01 · watermark 2026-12-01 (epic merged, #5996) · **Right approach.** Run by the spec
author; this session had no sub-agent tool.

1. **Reuse** — composes the bearer resolver and `pickPrincipalResolver`, extends
   `readBearerToken`. New: the link (D1).
2. **Prior art** — Jupyter and VS Code's server print a per-start token in a URL and open it;
   both accept that the same OS user can read it.
3. **Other shapes** — cookie, socket, environment variable: *Considered and dropped*.
4. **New factors** — #6007 files FIX-3036, the closure run, whose step D is this goal. No open PR
   touches these files.
5. **Necessity** — earns it: the hole is one request from a default run.
6. **Ergonomics** — nothing new on a normal start; a new tab costs a trip to the terminal.
7. **Concerns** — follow-ups inherit D1's cost; Kitchen Sink is served by Next, so FIX-3042
   needs its own way to show the link. Recorded.

## How it got here

- **Draft** — framed as "every caller is the operator" plus a framework premise that loopback is
  safe; a per-start credential from `@flow-state-dev/node` on the engine's bearer auth, handed over
  through a printed link because the page global is readable by the run it fences.

- **Review** — the loopback warning (draft D2) split out to FIX-3043, because it reached only
  default-resolver apps and the goal didn't need it. The super-app card (now D2) adds the
  credential only with a sign-in configured, over a dedicated channel, and names the env-held
  password. `launchToken` folded into `bearerToken`, handed over as one piece with the resolver.
  The debug routes went behind the credential. Owner and bot review.

- **Review, round 2** — security review: `CRON_SECRET` passes only on the scheduled source, as a
  scheduler, and the stand-in replays it on the operator routes; the unsigned proxy forwards the
  caller's `Authorization` and adds nothing. Codex: the unsigned super-app prints a link on its own
  origin, the DevTool gets the fragment too, and the resolver check runs per request, not only at
  start. Converged after this round.

## Notes from review

- "Absent→401 is the real delta from stock `createBearerSecretPrincipalResolver` (absent→`null` today). For implementers aiming at minimal code: an optional `requireBearer` (name negotiable) on the engine helper might make `operatorCredential()` mostly mint + memory lifetime + banner, reusing Shift Manager's multi-bearer pattern in `packages/shift-manager/teams/devteam/host.mts`. **Spec direction unchanged** — either shape is fine; flagging so the implementation PR doesn't carry a redundant wrapper by default." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6016#discussion_r4759491495))

These are inputs, not instructions. Adopt, adapt, or discard.

**Open: none.**
