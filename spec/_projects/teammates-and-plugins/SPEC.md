# Teammates and plugins

**Spec** · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Teammates used to run only from a clone of this repository, and the only way to extend it was to
edit its code. Its own extension model (`kits/` copied and merged at every start, kit screens,
`teammates.json`, `.teammates/`) was built for Teammates alone, so the next FSD app would have
rebuilt all of it. This project ships Teammates on a shared model instead: a **kit** declares
extension points, a **plugin** is a folder that fills them, and an **app kit** gives every FSD app
a `.flow-state/` folder, settings, UI slots and a CLI. Teammates 1.0 itself wrapped on Dec 13; the
app kit and plugins epics are at their closures.

## The outcome

| | |
|---|---|
| **Winning when** | Someone installs Teammates without cloning this repository, starts it in any folder, and extends it by adding a plugin to that folder's `.flow-state/` or installing one shared as a folder, git URL or archive. No change to FSD or to Teammates' code, a fill the app has no slot for is reported, never lost, and before the person running the app trusts a folder, only its `settings.json` is read, and its commands never run ([PD-6](DECISIONS.md#pd-6)) |
| **The read** | Two counts that fall to a floor. Non-test, non-Markdown files under `packages/` that name `.fsdev`: 22 on `main` at `d3c23f73`, the baseline; 25 at `3f16e9d4` (2026-12-10); **6 at `5be00173` (2026-12-13), the floor**: core's refusal by name (`OLD_LAYOUT`, [PR-5](BUSINESS-RULES.md)) and five files that only contain the string (`fsdevSignIn`, `fsd.fsdev.config.mts`). No file reads or writes the folder. Command: `git grep -l -F '.fsdev' main -- packages ':!**/test/**' ':!**/tests/**' ':!**/*.test.*' ':!**/*.md' \| wc -l`. Hand-written convention-loader lines: about 3,100 in `workforce/src/loader` and the skills reader ([FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166)), measured again when its loaders move onto slots |
| **Now** | 1.0 is three epics: 1 done · 2 in flight. Teammates 1.0 wrapped Dec 13, its clean-machine closure (FIX-3162) merged. The app kit's six build children are done and its closure is open; plugins' three build children are done and its closure is in development. Plugin Builder's first issues are next in the owner's queue |
| **Kill line** | The app kit is extracted from one app. If no second app arrives, it stays exactly what Teammates uses and nothing is designed ahead. Plugin Builder was the other half of this line, built only if hand-written plugins proved not enough; the owner queued its first issues on Dec 13, so the project does not close at 1.0 |

![The territory](figures/territory.svg)

Above the fence is how an app and a folder extend Teammates. The slot and kit machinery underneath
belongs to core and Workforce: this project adds a files option to it and moves where it writes.

## The epics — derived live 2026-12-13

| Epic | What it owns | State | Surface |
|---|---|---|---|
| [FIX-3151](https://linear.app/fixpoint-labs/issue/FIX-3151) · **Teammates 1.0** | The package and `teammates` command, Settings and restart, the server install behind a sign-in, Teammates on `.flow-state/` (FIX-3169), this repository's own install (FIX-3170), the closure (FIX-3162) | **done** 2026-12-13. Linear Done; all ten children Done, FIX-3158 closed as a duplicate. FIX-3236, FIX-3224 and FIX-3242 moved out of 1.0 by the owner | epic spec [#6281](https://github.com/fixpoint-labs/flow-state-dev/pull/6281), retained in [`specs/epics/FIX-3151/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3151) · closure [#6426](https://github.com/fixpoint-labs/flow-state-dev/pull/6426) merged, last child [#6444](https://github.com/fixpoint-labs/flow-state-dev/pull/6444) merged |
| [FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165) · **the app kit** | The UI slot kind and its build, the `.flow-state/` folder and scopes, `.fsdev/` replaced, plugin settings pages, the app CLI, absorbing `fsdev dev --app`, one sign-in on the app host. Children FIX-3176 to FIX-3181, closure FIX-3182 | **in flight** since 2026-12-10. Linear Spec Approved. FIX-3176 to FIX-3181 Done; keys per install (FIX-3230, [#6451](https://github.com/fixpoint-labs/flow-state-dev/pull/6451)) In Review; closure FIX-3182 open | epic spec [#6320](https://github.com/fixpoint-labs/flow-state-dev/pull/6320), retained in [`specs/epics/FIX-3165/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3165) |
| [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) · **plugins, and slots filled from files** | A files option on `slot.*`, required fills, Workforce's conventions moved onto it, plugin folders and sharing. Children FIX-3171 to FIX-3173, closure FIX-3175 | **in flight** since 2026-12-10. Linear In Development. FIX-3171 to FIX-3173 Done; closure FIX-3175 In Development | epic spec [#6319](https://github.com/fixpoint-labs/flow-state-dev/pull/6319), retained in [`specs/epics/FIX-3166/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3166) |
| [FIX-3167](https://linear.app/fixpoint-labs/issue/FIX-3167) · **Plugin Builder** | A teammate that writes a plugin into a staged copy, a diff you approve, restart with rollback, sandboxing designed; installing, exporting and managing plugins from inside Teammates (FIX-3227) | **not started**. Linear Backlog; FIX-3227 and FIX-3161 are next in the owner's queue | — |

1 done · 2 in flight · 1 not started. Multi-session conversations
(FIX-3168) is a backlog issue, not an epic: it is in [the plan](PLAN.md#what-is-deliberately-not-next).

```mermaid
flowchart LR
  K["FIX-3165 · the app kit"] -->|"the folder and its scopes"| P["FIX-3166 · plugins"]
  K -->|"the folder, UI slots, settings, CLI"| T["FIX-3151 · Teammates 1.0"]
  P -->|"plugin folders, slots from files"| T
  K -->|"the build, the shared-library list"| B["FIX-3167 · Plugin Builder"]
  P -->|"plugins, required fills"| B
  H["FIX-3130 · hooks · merged"] -.->|"slot.hooks, kit fills"| P
  classDef done stroke-width:2px
  class T done
```

Teammates 1.0 took the folder, UI slots and plugin folders from the other two and is done. Plugin
Builder starts on the same pieces, which have landed; their closures are still open.

**Status that disagrees.** FIX-3165 reads Spec Approved with its six build children Done, where
FIX-3166 reads In Development at the same step. The desktop app (FIX-3156, FIX-3228) and
FIX-3234 are next in the owner's queue and sit in no epic. FIX-3174, the optional `agents` and
`claude` plugins, no longer has FIX-3166 as its parent.

## What this project is not

- **Not a second app.** Shift Manager is on hold. The app kit holds what Teammates uses, nothing
  designed ahead for an app that does not exist ([PD-5](DECISIONS.md#pd-5)).
- **Not config shared across apps.** Config is namespaced per app until a second app exists.
- **Not per-person or per-org keys.** Model keys belong to the install ([PD-7](DECISIONS.md#pd-7));
  an org's own keys (FIX-3231) come later, and nothing built now closes them off.
- **Not an npm plugin ecosystem.** A plugin is a folder, bundled when it is built. A package is
  only for native code ([PD-3](DECISIONS.md#pd-3)).
- **Not the slot machinery.** `defineKit`, `slot.*` and hooks are core's; the hooks epic FIX-3130
  is merged. This project adds a files option and required fills, not a second way to declare a
  slot.
- **Not harness simplification or task links.** Each runs on its own.
