# FIX-2882 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-2882 · a run can act as the operator"] --> D1["D1 · a link printed in the terminal, opened by fsdev dev"]
  D1 -.->|"rejected"| X1a["the page global · one GET from a run lifts it"]
  D1 -.->|"rejected"| X1b["a one-time code for a cookie · a second sign-in to keep safe"]
  I --> D2["D2 · loopback warns, never silently passes"]
  D2 -.->|"rejected"| X2["refuse on loopback · most local apps stop starting"]
  I --> D3["D3 · the super-app's Teammates is wired here"]
  D3 -.->|"rejected"| X3["a follow-up · Teammates there answers 401 or stays open"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The operator gets the credential through a link `fsdev dev` prints and opens; the credential rides after the `#`, the tab keeps it, every call sends it as a bearer

| | |
|---|---|
| **Instead of** | Writing it into the page as `devtool.bearerToken` does today, or a one-time code that the server swaps for a cookie |
| **Because** | Whatever a page gets from the server, a run on loopback gets with the same `GET`. The operator's terminal is the one channel a run can't reach without reading files. The part after `#` never leaves the browser. A cookie gains nothing against a file-reading run and adds cross-site handling; every lab page already sends a bearer through `readBearerToken` |
| **Locks in** | A new tab, a bookmark or a restart needs the terminal's link again, in every app that adopts it (FIX-3040–3042). Public names `operatorCredential` (`@flow-state-dev/node`) and `devtool.launchToken`; the implementation PR adds an *operator credential* glossary entry |

![D1, how the operator's browser gets the credential: a printed link, chosen, beside the page global and a cookie. Decides it: a run on loopback fetches the page. Price: a new tab needs the link again](figures/d1-link.svg)

It comes down to a run fetching the page: the page global hands it the credential in one call.

**What would change my mind:** new tabs and restarts turn out to be most of the day. Then a cookie
earns its cost, set from the same link, never from the page.

<a name="d2"></a>
## D2 · On loopback, an app with no sign-in still starts, with a warning naming its flows

| | |
|---|---|
| **Instead of** | Refusing to start on loopback too, unless `--allow-unauthenticated` is passed |
| **Because** | 54 of the 62 app configs here set no `resolvePrincipal` (a grep, so a proxy), and they start under `fsdev dev` on loopback. Refusing stops each until it adds a flag that says nothing new. The premise was wrong, not the default: the guard stops calling loopback safe and says so each start; an app that runs harnesses takes the credential |
| **Locks in** | An outsider's app with no sign-in still serves every program on their machine as any user. The warning is the whole notice |

![D2, what loopback does for an app with no sign-in: warn, chosen, beside refuse. Decides it: most local apps would stop starting. Price: a warning is the only notice](figures/d2-loopback.svg)

It comes down to local starts: refusing breaks most of the repository's apps for a flag.

**What would change my mind:** you want "no sign-in" to be a choice an app states. Then refusal plus
a one-line opt-in in each config is the honest default, paid once across the repository.

<a name="d3"></a>
## D3 · Teammates behind the super-app is wired in this issue

| | |
|---|---|
| **Instead of** | Leaving the super-app to a follow-up, as epic D3 did for the other apps |
| **Because** | The super-app starts Teammates with `fsdev dev --no-open` behind its own sign-in. Once Teammates needs the credential, the proxy carries it or every signed-in call gets 401; exempting that start leaves the hole open on the one deployment with a sign-in. The launcher hands the credential over a pipe, never the environment, and the proxy adds it after its check |
| **Locks in** | This issue touches `apps/super-app`, Teammates' entry only. Its other three apps keep their entries until their follow-ups |

![D3, where the super-app's Teammates gets wired: this issue, chosen, beside a follow-up. Decides it: Teammates behind the proxy breaks or stays open the day this merges. Price: a fourth area in this change](figures/d3-super-app.svg)

It comes down to merge day: a follow-up leaves Teammates behind the proxy broken or open.

**What would change my mind:** nobody runs Teammates through the super-app. Then its entry can wait
for its own issue, and this change stays in the lab and the framework.

## Decided, not asked

- **Every Teammates route needs the credential**, not a list of operator-only routes: the lab has
  one user, and a list misses the next route. Pages, assets and `/healthz` hold no secret.
- **The convergence point is the host resolver.** `operatorCredential().resolvePrincipal` alone
  names the operator. At start every served flow must resolve through it (`pickPrincipalResolver`);
  a flow with its own resolver stops the start. None has one today (searched `authentication: {`
  in workforce, harness-manager, orchestration, memory).
- **The credential lives only in the server's memory.** A same-user program reads
  `/proc/<pid>/environ` and `cmdline`, not another process's memory under the default `ptrace`
  scope. Its only exits: the banner, the opened link, the super-app's pipe.
- **Absent and wrong both answer 401.** The engine's bearer resolver returns `null` when the
  header is absent; the operator resolver refuses instead.
- **The scheduled tick keeps `CRON_SECRET`**, made per start when unset, as Shift Manager does.
  Stated in the debt, not closed here.
- **Under `--watch`, a restart is a new start**, with a new link.
- **The lab's own tests and goals keep working**: the 21 goals and 10 lab tests that open the lab
  (a grep for `openTeammates` or `labs/teammates`) take the credential from the host's declared
  `devtool` block, in process.
- **Opening the browser puts the link on a command line for a moment** (`open`, `xdg-open`). A run
  watching processes could catch it: the file-reading class the limit names.
- **The bind guard's Host-header check stays.** It fences other websites, and it was right.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Gate a list of operator-only routes | Misses the next route |
| A Unix socket, `0600` | The run is the same OS user |
| An environment variable for the terminal | `/proc/<pid>/environ` hands it to the run |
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
  starts Teammates behind its own sign-in. These shaped D1 and D3.

## Analysis

2026-12-01 · watermark 2026-12-01 (epic merged, #5996) · **Right approach.** Run by the spec
author; this session had no sub-agent tool.

1. **Reuse** — composes the bearer resolver and `pickPrincipalResolver`, reuses
   `networkAuthenticationError`, extends `readBearerToken`. New: the link (D1).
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

**Open: none.**
