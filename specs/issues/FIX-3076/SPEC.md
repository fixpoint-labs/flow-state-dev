# FIX-3076 · `fsdev serve` has no way to hand over the operator credential

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today (with FIX-2882) | After |
|---|---|---|
| **starts Teammates with `fsdev dev`** | Gets a link with the credential after the `#` | The same |
| **starts Teammates with `fsdev serve`** | The server starts, prints no link, and answers every call 401 for as long as it runs | Refused at start, with one line: this config mints an operator credential, use `fsdev dev`, or start it from a launcher that asks for the credential ([D1](DECISIONS.md#d1)) |
| **is a launcher that starts `fsdev serve`** (a goal, a test, a script) | No way to get the credential | Sets `FSDEV_CREDENTIAL_CHANNEL=ipc`, starts the child with an IPC channel, and gets `{ fsdevOperatorCredential }` once the server is up. The same message `fsdev dev` already sends the super-app |
| **reads a `fsdev serve` log** (journald, a file, a PaaS log view) | Holds no credential | Still holds none. `fsdev serve` never prints it |
| **serves an app with no operator credential** | Works | The same, byte for byte |

FIX-2882 (PR #6110) gives Teammates a per-start operator credential and hands it over in the
link `fsdev dev` prints. `fsdev serve` prints no link, so a Teammates server it starts can't be
called by anyone. Two kit goals serve Teammates that way and then call it:
`goals/kits/an-app-is-config-ui-and-small-flows/leg-b.mts` and
`goals/kits/workforce-and-harnesses-install-as-kits/run.mts`.

## The goal, and how we'll know it's met

**A server `fsdev serve` starts with an operator credential is reachable by the process that
started it, and by nobody who only reads its output. A start that has no one to hand the
credential to fails at once instead of running unreachable.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Nobody can call a Teammates server started with `fsdev serve`", and the two kit goals that do it get 401 ([FIX-3076](https://linear.app/fixpoint-labs/issue/FIX-3076)) |
| **Smaller, and rejected** | Switch the two goals to `fsdev dev --no-open`. The goals then pass, and `fsdev serve` still starts a server no one can call, with no word why. The goals also lose the production path they exist to prove (the real install under `fsdev serve`) |
| **Not done if** | The credential appears in `fsdev serve`'s stdout or stderr · a `fsdev serve` with a credential and no channel binds a port · an app with no credential sees any change · the goals get the credential by a route other than the IPC message |

```mermaid
flowchart LR
  G["goal · spawns fsdev serve on Teammates · IPC + FSDEV_CREDENTIAL_CHANNEL=ipc"] --> M["{ fsdevOperatorCredential } message"]
  M -->|"Bearer on every call"| P["the goal's legs pass · PASS"]
  O["log scan · stdout + stderr"] -->|"credential not found"| P2["PASS"]
  N["same start · no channel"] -->|"exits non-zero before it listens · names fsdev dev"| P3["PASS"]
  C["control · no Bearer"] -.-> F["must FAIL · 401"]
```

| How we verify | |
|---|---|
| **Goal check** | The two kit goals above, run on the real path (`fsdev serve` child, loopback, `GOAL_HARNESS=stub`, no model). Both PASS. Verdict in the implementation PR |
| **Signal** | Each goal's Teammates legs pass with the credential from the IPC message. The served log holds no `fsd-token` and no credential bytes |
| **Unit level** | `packages/fsdev` tests: with the channel, the message carries the credential and nothing prints it; without it, `executeServeCommand` throws a config error before binding and the FlowState is disposed; a config with no credential starts as today |
| **Control that must fail** | Run `an-app-is-config-ui-and-small-flows` leg b with the goal sending no bearer (`GOAL_CONTROL=no-credential`): FAIL on 401. Shown before the PASS |

## What changes

```mermaid
flowchart LR
  S["fsdev serve · config declares an operator credential?"] -->|"no"| A["starts as today"]
  S -->|"yes · FSDEV_CREDENTIAL_CHANNEL=ipc and an IPC channel"| B["starts · sends { fsdevOperatorCredential } once ready"]
  S -->|"yes · no channel"| C["refuses before it listens · exit 3 · names fsdev dev"]
```

**`fsdev serve`** reads the config's `devtool.bearerToken`. When it is an operator credential
(the object `operatorCredential()` puts there), `serve` passes the declared devtool block on to
`@flow-state-dev/node`'s `serve()`, so the check that every served flow resolves through the
credential's resolver runs here too. Then it sends the credential over IPC, or refuses.

**The channel's name** loses its `DEV`: `FSDEV_DEV_CREDENTIAL_CHANNEL` becomes
`FSDEV_CREDENTIAL_CHANNEL`, in `fsdev dev`, `fsdev serve` and the super-app's launcher. Both
commands read it, then delete it from their environment, as `dev` does today.

**The two goals** start `fsdev serve` with `stdio: ["ignore", "pipe", "pipe", "ipc"]` and the
channel set, wait for the message, and send `Authorization: Bearer …` on every call (the client
`fetcher`, and the plain `fetch` calls).

```diff
- Server running at http://127.0.0.1:4000
+ (no channel)
+ Refusing to start: this config mints an operator credential, and `fsdev serve` never prints it.
+ Use `fsdev dev`, or start `fsdev serve` from a launcher with FSDEV_CREDENTIAL_CHANNEL=ipc and an IPC channel.
```

**Docs:** `docs/architecture/authentication.md` gains one line beside FIX-2882's: `fsdev serve`
hands the credential only over IPC. At release, from the changeset: `reference/cli.md`
(`fsdev serve` refuses a config with an operator credential unless a launcher asks for it). No
new page.

## What stays as it is

- `fsdev dev`'s link, banner and super-app handoff (only the variable's name changes).
- `fsdev serve` for every app that declares no operator credential, and its network-bind guard.
- Teammates' host and `operatorCredential()`.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The IPC handoff in `fsdev dev` (`{ fsdevOperatorCredential }`, read by the super-app and `--watch`) | **Reuses.** `fsdev serve` sends the same message. Not a second way to hand over the credential |
| `operatorCredentialError()` check in `@flow-state-dev/node`'s `serve()` | **Reuses**, by passing the devtool block. No new check |
| `declaredDevtoolConfig()` in `packages/fsdev` | **Reuses** to read the block |
| `goals/teammates-lab/lab.mts`'s `lab()` (a fetcher that sends the credential) | **Reuses** in the two kit goals, if its import fits; else the same three lines |

**Debt.** A person who wants a long-lived Teammates server on their own machine still uses
`fsdev dev` (or `@flow-state-dev/node`'s `serve()` from their own script). That matches what
Teammates is: one operator, local.

Builds on FIX-2882 (#6110); the implementation PR stacks on it until it merges.
