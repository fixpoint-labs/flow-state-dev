# Teammates and plugins

**Spec** · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Teammates works today, but only from a clone of this repository, and the only way to extend it is
to edit its code. Its own extension model (`kits/` copied and merged at every start, kit screens,
`teammates.json`, `.teammates/`) was built for Teammates alone, so the next FSD app would rebuild
all of it. This project ships Teammates 1.0 on a shared model instead: a **kit** declares
extension points, a **plugin** is a folder that fills them, and an **app kit** gives every FSD app
a `.flow-state/` folder, settings, UI slots and a CLI.

## The outcome

| | |
|---|---|
| **Winning when** | Someone installs Teammates without cloning this repository, starts it in any folder, and extends it by adding a plugin to that folder's `.flow-state/` or installing one shared as a folder, git URL or archive. No change to FSD or to Teammates' code, a fill the app has no slot for is reported, never lost, and before the person running the app trusts a folder, only its `settings.json` is read, and its commands never run ([PD-6](DECISIONS.md#pd-6)) |
| **The read** | Two counts that fall to a floor. Non-test, non-Markdown files under `packages/` that name `.fsdev`: 22 on `main` at `d3c23f73`, the baseline; 25 at `3f16e9d4` (2026-12-10), the three new ones in the Teammates package #6282 landed. Zero is done. Command: `git grep -l -F '.fsdev' main -- packages ':!**/test/**' ':!**/tests/**' ':!**/*.test.*' ':!**/*.md' \| wc -l`. Hand-written convention-loader lines: about 3,100 in `workforce/src/loader` and the skills reader ([FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166)), measured again when its loaders move onto slots |
| **Now** | 1.0 is three epics: 0 done · 3 in flight, all three directions approved on Dec 10. Teammates 1.0 has its package merged and is building Settings and the server install; the app kit's six children are in spec; plugins' five are filed. Plugin Builder is optional, behind the kill line |
| **Kill line** | The app kit is extracted from one app. If no second app arrives, it stays exactly what Teammates uses and nothing is designed ahead. If hand-written plugins prove enough, Plugin Builder is not built and the project closes at 1.0 |

![The territory](figures/territory.svg)

Above the fence is how an app and a folder extend Teammates. The slot and kit machinery underneath
belongs to core and Workforce: this project adds a files option to it and moves where it writes.

## The epics — derived live 2026-12-10

| Epic | What it owns | State | Surface |
|---|---|---|---|
| [FIX-3151](https://linear.app/fixpoint-labs/issue/FIX-3151) · **Teammates 1.0** | The package and `teammates` command, Settings and restart, the server install behind a sign-in, Teammates on `.flow-state/` (FIX-3169), this repository's own install, the closure (FIX-3162) | **in flight** since 2026-12-08, direction approved Dec 10. Linear In Development | epic spec [#6281](https://github.com/fixpoint-labs/flow-state-dev/pull/6281) merged · package [#6282](https://github.com/fixpoint-labs/flow-state-dev/pull/6282) merged · [#6321](https://github.com/fixpoint-labs/flow-state-dev/pull/6321), [#6322](https://github.com/fixpoint-labs/flow-state-dev/pull/6322) draft · amendment [#6323](https://github.com/fixpoint-labs/flow-state-dev/pull/6323) open |
| [FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165) · **the app kit** | The UI slot kind and its build, the `.flow-state/` folder and scopes, `.fsdev/` replaced, plugin settings pages, the app CLI, absorbing `fsdev dev --app`. Children FIX-3176 to FIX-3181, closure FIX-3182 | **in flight** since 2026-12-10, direction approved Dec 10. Linear Spec Approved; one spec-set PR for FIX-3176 to FIX-3181 next | epic spec [#6320](https://github.com/fixpoint-labs/flow-state-dev/pull/6320) merged at `3f16e9d4`, retained in [`specs/epics/FIX-3165/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3165) |
| [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) · **plugins, and slots filled from files** | A files option on `slot.*`, required fills, Workforce's conventions moved onto it, plugin folders and sharing, optional `agents` and `claude` plugins. Children FIX-3171 to FIX-3174, closure FIX-3175 | **in flight** since 2026-12-10, direction approved Dec 10. Linear In Development; children Backlog | epic spec [#6319](https://github.com/fixpoint-labs/flow-state-dev/pull/6319) merged at `f32aefda`, retained in [`specs/epics/FIX-3166/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3166) |
| [FIX-3167](https://linear.app/fixpoint-labs/issue/FIX-3167) · **Plugin Builder** | A teammate that writes a plugin into a staged copy, a diff you approve, restart with rollback, sandboxing designed | *optional*, behind the kill line. Linear Backlog; waits on FIX-3165 and FIX-3166 | — |

1.0: 0 done · 3 in flight, every direction approved. Plugin Builder optional, not started. Multi-session conversations
(FIX-3168) is a backlog issue, not an epic: it is in [the plan](PLAN.md#what-is-deliberately-not-next).

```mermaid
flowchart LR
  K["FIX-3165 · the app kit"] -->|"the folder and its scopes"| P["FIX-3166 · plugins"]
  K -->|"the folder, UI slots, settings, CLI"| T["FIX-3151 · Teammates 1.0"]
  P -->|"plugin folders, slots from files"| T
  K -->|"the build, the shared-library list"| B["FIX-3167 · Plugin Builder · optional"]
  P -->|"plugins, required fills"| B
  H["FIX-3130 · hooks · merged"] -.->|"slot.hooks, kit fills"| P
```

Teammates 1.0 needs the app kit and plugins only for its move onto `.flow-state/`; its package,
Settings and server install run now. Plugin Builder starts, if the kill line lets it, once both
have landed their folder and slot pieces.

**Status that disagrees.** FIX-3156, the macOS app, is in the project and in no epic. FIX-3165
reads Spec Approved and FIX-3166 In Development for the same step, a merged epic spec.

## What this project is not

- **Not a second app.** Shift Manager is on hold. The app kit holds what Teammates uses, nothing
  designed ahead for an app that does not exist ([PD-5](DECISIONS.md#pd-5)).
- **Not config shared across apps.** Config is namespaced per app until a second app exists.
- **Not an npm plugin ecosystem.** A plugin is a folder, bundled when it is built. A package is
  only for native code ([PD-3](DECISIONS.md#pd-3)).
- **Not the slot machinery.** `defineKit`, `slot.*` and hooks are core's; the hooks epic FIX-3130
  is merged. This project adds a files option and required fills, not a second way to declare a
  slot.
- **Not harness simplification or task links.** Each runs on its own.
