# FIX-3076 · `fsdev serve` has no way to hand over the operator credential

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today (with FIX-2882) | After |
|---|---|---|
| **starts Teammates with `fsdev dev`** | Gets a link with the credential after the `#` | The same |
| **starts Teammates with `fsdev serve`** | The server starts, prints no link, and answers every call 401 for as long as it runs | Refused at start, with one line: this config mints an operator credential, which only `fsdev dev` hands over; use `fsdev dev` ([D1](DECISIONS.md#d1)) |
| **reads a `fsdev serve` log** | Holds no credential | Still holds none |
| **serves an app with no operator credential** | Works | The same, byte for byte |
| **runs the two kit goals that serve Teammates** | 401 on every call to Teammates | They start Teammates with `fsdev dev --no-open`, as the teammates-lab goals do, and send the credential its banner prints |

FIX-2882 (PR #6110) gives Teammates a per-start operator credential and hands it over in the
link `fsdev dev` prints. `fsdev serve` prints no link, so a Teammates server it starts can't be
called by anyone. Two kit goals serve Teammates that way and then call it:
`goals/kits/an-app-is-config-ui-and-small-flows/leg-b.mts` and
`goals/kits/workforce-and-harnesses-install-as-kits/run.mts`.

## The goal, and how we'll know it's met

**No command starts a server with an operator credential that nobody can call. `fsdev serve`
refuses such a config at start, by name; the kit goals reach Teammates the way every other
Teammates goal does.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Nobody can call a Teammates server started with `fsdev serve`", and the two kit goals that do it get 401 ([FIX-3076](https://linear.app/fixpoint-labs/issue/FIX-3076)) |
| **Smaller, and rejected** | Switch the two goals to `fsdev dev` and leave `fsdev serve` alone. The goals pass, and `fsdev serve` still starts a server no one can call, with no word why |
| **Bigger, and rejected** | Teach `fsdev serve` a handoff (print on loopback, or IPC to a launcher). No supported way to run Teammates goes through `fsdev serve` (its README serves it with `fsdev dev`; it is one operator, local), so this builds a second handoff for no user ([D1](DECISIONS.md#d1)) |
| **Not done if** | A `fsdev serve` with an operator credential binds a port · the refusal doesn't name `fsdev dev` · an app with no credential sees any change · a kit goal reaches Teammates without the credential |

```mermaid
flowchart LR
  S["fsdev serve · Teammates' config"] -->|"exits 3 before it listens · names fsdev dev"| P1["PASS"]
  G["kit goals · fsdev dev --no-open · credential from the banner"] -->|"Bearer on every call"| P2["Teammates legs pass · PASS"]
  C["control · goal sends no Bearer"] -.-> F["must FAIL · 401"]
```

| How we verify | |
|---|---|
| **Goal check** | The two kit goals above, on the real path (a `fsdev dev --no-open` child on loopback, `GOAL_HARNESS=stub`, no model). Both PASS. Verdict in the implementation PR |
| **Unit level** | `packages/fsdev` serve test: a config whose `devtool.bearerToken` is an operator credential makes `executeServeCommand` throw a config error naming `fsdev dev`, binds nothing, and disposes the FlowState; a config with no credential starts as today |
| **Control that must fail** | `GOAL_CONTROL=no-credential` on leg b (the goal sends no bearer): FAIL on 401. Shown before the PASS |

## What changes

```mermaid
flowchart LR
  S["fsdev serve · config declares an operator credential?"] -->|"no"| A["starts as today"]
  S -->|"yes"| C["refuses before serve() · exit 3 · names fsdev dev"]
```

**`fsdev serve`** reads the config's `devtool.bearerToken` (through `declaredDevtoolConfig`).
When it is an operator credential (the object `operatorCredential()` puts there), it disposes the
FlowState and throws a config error before calling `@flow-state-dev/node`'s `serve()`. Nothing
else in `fsdev serve`, `fsdev dev` or `@flow-state-dev/node` changes.

```diff
+ Refusing to start: this config mints an operator credential, and only `fsdev dev` hands it over.
+ Use `fsdev dev`.
```

**The two goals** start Teammates with `fsdev dev --no-open --host 127.0.0.1 --port <n>` and
reuse `goals/teammates-lab/lab.mts`'s `credentialIn()` and `lab()` (its `fetcher` sends the
bearer). Readiness becomes "the banner printed the credential and the server answers", or "the
child exited". The `b:folder` leg, where the host refuses a stray file, resolves on the exit with
no credential printed. The `workforce-and-harnesses-install-as-kits` leg b (claude-code-style,
which mints no credential) keeps `fsdev serve`.

**Docs:** `docs/architecture/authentication.md` gains one line beside FIX-2882's: `fsdev serve`
refuses an operator-credential config. At release, from the changeset: `reference/cli.md`. No
new page.

## What stays as it is

- `fsdev dev`'s link, banner, super-app IPC handoff and `FSDEV_DEV_CREDENTIAL_CHANNEL`.
- `fsdev serve` for every app that declares no operator credential, and its network-bind guard.
- `ServeOptions.devtoolConfig` in `@flow-state-dev/node`, still set only by `fsdev dev`.
- Teammates' host and `operatorCredential()`.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `declaredDevtoolConfig()` in `packages/fsdev` | **Reuses** to read the block |
| `fsdev serve`'s start-failure path (dispose, `CliError`, exit 3) | **Reuses** for the refusal |
| `goals/teammates-lab/lab.mts` (`credentialIn`, `lab`) | **Reuses** in the two kit goals. One way a goal gets the credential |

**Debt.** None new. A long-lived Teammates server uses `fsdev dev`, which is what its README
already says. If a real app ever needs an operator credential under `fsdev serve`, a handoff for
it is a new issue.

Builds on FIX-2882 (#6110); the implementation PR stacks on it until it merges.
