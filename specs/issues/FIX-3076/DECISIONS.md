# FIX-3076 · Decisions

[Spec](SPEC.md) · **Decisions**

## D1

**`fsdev serve` refuses a config that declares an operator credential, naming `fsdev dev`. The
two kit goals start Teammates with `fsdev dev`.**

| | |
|---|---|
| **Instead of** | (a) Print the link when bound to loopback. (b) Hand the credential over IPC to a launcher that asks, else refuse (this spec's first draft) |
| **Because** | No supported way to run Teammates goes through `fsdev serve`: its README serves it with `fsdev dev`, and it is one operator, local. The kit goals don't test `fsdev serve` itself (leg b is about "the host, its kits, its coding flow and its folder"; both commands load the config through the same `resolveRuntimeSource`), and the teammates-lab goals already take the credential from `fsdev dev`'s banner. (a) puts a secret in a production log: `fsdev serve`'s documented local recipe is `HOST=127.0.0.1` behind a proxy. (b) makes `fsdev serve` a second command that hands the credential over, with no user (Jake, 2026-12-01: one mechanism per job) |
| **Locks in** | `fsdev serve`'s refusal, exit 3. No new name |
| **What would change it** | A real deployment that runs an operator-credential app under `fsdev serve`. Then (b), as a new issue |

```mermaid
flowchart LR
  Q{"fsdev serve with an operator credential"} -->|"print on loopback"| A["works by hand · credential in a production log"]
  Q -->|"IPC, else refuse"| B["second handoff · no user needs it"]
  Q -->|"refuse, goals use fsdev dev"| C["one handoff · a bare start fails at once, named"]
```

## Decided, not asked

- **Refuse before calling `serve()`**, exit 3 (`EXIT_CONFIG_ERROR`), and dispose the FlowState,
  as `serve`'s other start failures do. `ServeOptions.devtoolConfig` stays `fsdev dev`'s only.
- **Changeset:** one `patch` on `@flow-state-dev/fsdev` for the refusal. None for the goals.

## Considered and dropped

- **A `--print-credential` flag.** An opt-in to put a secret in a log. A person at a terminal
  has `fsdev dev` for that.

## Notes from review

- Round 1 (#6111): the first draft's D1 (IPC handoff) changed to refusal after review found no
  `fsdev serve` user for an operator-credential app. The goals' readiness moves from an
  unauthenticated `GET /api/flows` to the banner's credential, or the child's exit.

## Open
