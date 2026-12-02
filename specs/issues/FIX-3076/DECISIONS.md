# FIX-3076 · Decisions

[Spec](SPEC.md) · **Decisions**

## D1

**`fsdev serve` hands the operator credential only over IPC to a launcher that asks, and refuses
to start when none asks. It never prints it.**

| | |
|---|---|
| **Instead of** | (a) Print the link when bound to loopback, as `fsdev dev` does. (b) IPC only, and start anyway when no launcher asks. (c) Refuse every config that declares a credential |
| **Because** | `fsdev serve` is the production command. Its output goes to a log a supervisor keeps (journald, a file, a PaaS view), and `HOST=127.0.0.1` behind a reverse proxy is its documented local-only recipe, so loopback does not mean a person at a terminal. A credential in that log is one a coding run on the same machine can read (a). With no launcher asking, the server runs and 401s every call forever, a broken start found late (b). (c) loses the two kit goals' production path, which is what they test. The IPC message is the one `fsdev dev` already sends the super-app, so this adds no second mechanism (Jake, 2026-12-01: one mechanism per job) |
| **Locks in** | The variable `FSDEV_CREDENTIAL_CHANNEL` (renamed from `FSDEV_DEV_CREDENTIAL_CHANNEL`, which ships only with FIX-2882 and has no user yet). `fsdev serve`'s refusal, exit 3 |

```mermaid
flowchart LR
  Q{"fsdev serve with an operator credential"} -->|"print on loopback"| A["works by hand · credential in a production log"]
  Q -->|"IPC, else refuse"| B["launchers work · a bare start fails at once, named"]
  Q -->|"IPC, else start"| C["launchers work · a bare start runs and 401s forever"]
  Q -->|"always refuse"| D["nothing leaks · kit goals lose fsdev serve"]
```

## Decided, not asked

- **Rename the channel variable** to `FSDEV_CREDENTIAL_CHANNEL`: two commands read it now. It
  has not shipped (FIX-2882 is unmerged), so there is no old name to refuse.
- **Refuse before listening**, exit 3 (`EXIT_CONFIG_ERROR`), and dispose the FlowState, as
  `serve`'s other start failures do.
- **Send the message after `ready()`**, not at bind, so a launcher that gets it can call at once.
- **No changeset for the goals.** One `patch` changeset on `@flow-state-dev/fsdev` for the
  refusal and the channel.

## Considered and dropped

- **A `--print-credential` flag.** An opt-in to put a secret in a log. A person at a terminal
  has `fsdev dev` for that.

## Open
