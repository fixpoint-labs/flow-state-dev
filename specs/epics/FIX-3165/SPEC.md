# FIX-3165 · App kit: the base every FSD app starts from

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **builds the next app on FSD** | Rebuilds a folder, settings, a data folder, a CLI and a supervisor, as Teammates did in `packages/teammates/server/` | Starts from `@flow-state-dev/app`: `init`, `start`, `doctor`, `supervise`, `open`, and the settings and keys APIs |
| **writes a plugin with a screen or settings** | Can add a screen only to Teammates, through its own `defineScreens` loader (#6285, draft), and can't add settings without editing the Settings screen | Fills a UI slot with a component, and gets a settings page from `plugin.json` → `config` |
| **runs an app in a repository** | Three folders: `teammates.json`, `.teammates/` and `.fsdev/` | One: `.flow-state/`, committed config with its data and keys ignored |
| **lets a coding run work in their repository** | Must add `**/.fsdev/` to their `.gitignore`, or the run is refused | Adds nothing |
| **maintains fsdev** | Two app hosts: `fsdev dev --app`, and Teammates' start over it | One, in the app kit; `fsdev dev --app` calls it |

**Why now.** Teammates is the first real app on FSD, and its host layer is about to ship in #6282.
FIX-3166 (plugins) and FIX-3151 (Teammates 1.0) both need a folder, scopes and UI slots to build
on. Extracted now, the next app starts from it; later, it is a second copy.

## The goal, and how we'll know it's met

**An app built on FSD boots from a `.flow-state/` folder through the app kit alone: its settings,
keys, data, UI fills and plugin settings pages all come from that folder, and nothing writes
`.fsdev/`.**

| Is it the right goal? | |
|---|---|
| **The real need** | The next app must not rebuild the host layer, and plugins need one way to add a screen or a setting |
| **Smaller, and rejected** | "Teammates moves to `.flow-state/`." FIX-3169 alone meets it, and the next app still copies Teammates' `server/` |
| **Bigger, and not this epic's** | Slots filled from files, plugin folders, sharing (FIX-3166); config shared across apps, which waits for a second app |
| **Not done if** | Leg a's app imports anything from `@flow-state-dev/teammates` · a file outside `data/` or `.env` is ignored by the folder's `.gitignore` · anything writes `.fsdev/` · `fsdev dev --app` serves through code of its own · the renderer registry and UI slots are two ways to draw an item · a closure finding is open |

```mermaid
flowchart LR
  A["one main commit"] --> L1["leg a · a new app on the kit alone · init then start"]
  A --> L2["leg b · Teammates · after FIX-3169"]
  A --> L3["leg c · a coding run asks in a bare repo"]
  L1 -->|"settings, data, a UI fill, a plugin page · all from .flow-state"| P["PASS · the goal is met"]
  L2 -->|"boots from .flow-state"| P
  L3 -->|"question read · git status clean"| P
  C["controls · teammates.json or .fsdev present · today's main"] -.->|"must FAIL"| A
```

Leg a is the one the smaller goal skips: an app that is not Teammates.

| How we verify | |
|---|---|
| **Goal check** | The closure, FIX-3182, on one `main` commit after every other child merges. Leg a is a new goal under `goals/app-kit/`, so the lead measure gains a defined, passing goal |
| **Signal** | a: the page loads; the app's settings come from `.flow-state/settings.json`, its store sits in `.flow-state/data/<app>/`, a UI fill draws in its slot, a plugin's page saves a value under its key. b: Teammates' goal set passes on `.flow-state/`. c: the question is read and `git status --porcelain` is empty. A repository check finds no writer of `.fsdev` |
| **Input** | A fresh temp folder per run; a setting value and a plugin config value chosen at random |
| **Anti-game** | Assert on the page, the files on disk and git, never on a child's own return value; leg a's app is the goal's fixture, not Teammates |
| **Control that must fail** | A folder holding `teammates.json` or `.fsdev/` is refused by name. Today's `main`: every leg fails |

## What's in the box

![In the box: @flow-state-dev/app with resolveScopes, dataDir, the settings and keys APIs, the UI slot value with its build, HOST_LIBRARIES and UiSlot, the plugin settings page, one app host and the CLI. Fence: the folder's names are spelled in one module, and only data and .env are ignored. Composed in by the app: its settings schema, its default folder, its own slots and its Settings screen. Replaced in one line: .fsdev, fsdev's own app host, Teammates' server copy, the renderer registry as a second way. Not built: slots filled from files and plugin folders, config shared across apps, a generic settings frame, left nav and command palette](figures/end-state.svg)

The box is what an app gets without writing it. The fence is [ER-1](DECISIONS.md#who-owns-what): one
module names the folder, so a second writer can't drift.

**Docs:** one story, "start an app from a folder: `init`, `start`, and what `.flow-state/` holds",
carried in FIX-3176's changeset; FIX-3178 adds UI slots and FIX-3180 plugin settings pages, each
in its own changeset. Each child updates the contributor docs it touches.

## The set · as of 2026-12-10

A dated snapshot; live state is Linear.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3176](https://linear.app/fixpoint-labs/issue/FIX-3176) · folder | `@flow-state-dev/app`; `resolveScopes`, `dataDir`, the settings and keys APIs, the folder's `.gitignore`, the names module | Every other child, FIX-3166 and FIX-3169 build on it | Backlog |
| [FIX-3177](https://linear.app/fixpoint-labs/issue/FIX-3177) · `.fsdev/` replaced | Every writer moved under `.flow-state/data/`; harness-manager's run files ([D3](DECISIONS.md#d3)); `.fsdev/` refused by name | The brief: replaced, not kept beside | Backlog · blocked by 3176 |
| [FIX-3178](https://linear.app/fixpoint-labs/issue/FIX-3178) · UI slots | The UI slot value, the one bundler (`bundleEntry`, browser and node), `HOST_LIBRARIES`, loading through a view, the renderer registry as a UI slot | The UI half; FIX-3166 bundles `kit/` with it | Backlog · blocked by 3176 |
| [FIX-3179](https://linear.app/fixpoint-labs/issue/FIX-3179) · Teammates' first slots | Sidebar tabs, a tab's items, the sheets they open | The UI slot's first consumer | Backlog · blocked by 3178; build after #6282 |
| [FIX-3180](https://linear.app/fixpoint-labs/issue/FIX-3180) · plugin settings | A page per plugin from `plugin.json` → `config`, mounted by Teammates' Settings screen | A plugin adds settings without editing the app | Backlog · blocked by 3176 |
| [FIX-3181](https://linear.app/fixpoint-labs/issue/FIX-3181) · host and CLI | One app host; `init`, `start`, `doctor`, `supervise`, `open`; `fsdev dev --app` on it | The CLI half; one host | Backlog · blocked by 3176; build after #6282 |
| [FIX-3182](https://linear.app/fixpoint-labs/issue/FIX-3182) · closure · **required** | Three legs, the `.fsdev` check, every child's check, the seams | Proves the whole | Backlog · blocked by 3176–3181 |

Six children and a closure. Teammates' own move is FIX-3169's, under FIX-3151, and consumes
3176 and 3181 ([D1](DECISIONS.md#d1)). If FIX-3179 finds no decision of its own, it folds into
FIX-3178; if FIX-3180 does, it folds into FIX-3176.

## How the issues flow into each other

```mermaid
flowchart LR
  P6282["#6282 · Teammates package · merging"] -.-> T
  P6282 -.-> H
  F3166["FIX-3166 · plugins · plugin.json and files"] -.-> S
  A["FIX-3176 · folder"] -->|"dataDir"| X["FIX-3177 · .fsdev replaced"]
  A -->|"the package"| U["FIX-3178 · UI slots"]
  U -->|"the slot value and UiSlot"| T["FIX-3179 · Teammates' slots"]
  A -->|"the settings API"| S["FIX-3180 · plugin settings"]
  A -->|"scopes and settings"| H["FIX-3181 · host and CLI"]
  A --> R["FIX-3169 · Teammates on .flow-state · FIX-3151"]
  H --> R
  X --> Z["FIX-3182 · closure · required"]
  T --> Z
  S --> Z
  H --> Z
```

An edge is what one issue hands the next; a dashed input is consumed, never parented. FIX-3176
goes first; the other five run in parallel; FIX-3169 is FIX-3151's child and leg b of the closure
waits for it.

## What stays as it is

- **Teammates' own Settings screen** (FIX-3154): model, keys, harness, checks. It mounts the plugin
  pages; the kit builds no settings frame.
- **Restart on change** stays exit code 75 and a supervisor (FIX-3151 D7). No live reload.
- **`defineKit`, `slot.*` and kit fills.** A UI slot is an ordinary slot ([D4](DECISIONS.md#d4)).
- **The DevTool** beside an app, on its own port.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| Teammates' `server/` (#6282, 765 lines): init, settings, env file, doctor, start, supervise, open | **Extracted** into the kit (FIX-3176, FIX-3181); Teammates' copy deleted |
| fsdev's app hook (`commands/dev.ts`, `dev-app.ts`, `dev-watch.ts`) | **Moved** into the kit; `fsdev dev --app` calls it (FIX-3181) |
| `.fsdev/`: 22 non-test files under `packages/` on `main` at d3c23f73 | **Replaced**, refused by name (FIX-3177) |
| Kit screens in #6285 (`defineScreens`, esbuild, `KIT_RUNTIME_MODULES`) | **Extracted** as UI slots; `defineScreens` not kept (FIX-3178, FIX-3179) |
| `RendererRegistry` (`react/src/registry/block-renderers.ts`) | **Kept** as the shape; a UI slot's resolved value (FIX-3178) |
| [FIX-2626 D1](../../issues/FIX-2626/DECISIONS.md) and [FIX-2618](../FIX-2618/DECISIONS.md) ER-5: a kit has no client runtime | **Kept**: the browser half is the package's own export ([D4](DECISIONS.md#d4)) |
| [FIX-3151](../FIX-3151/DECISIONS.md) D2, ER-2 (`teammates.json`), D5 (Teammates' loader) | **Superseded** already by FIX-3151's Dec 10 amendment; this set builds what replaces them |
| FIX-3151 ER-1, ER-5, D7 | **Kept**: every route runs the `teammates` command; nothing the server writes leaves the working root; exit 75 |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `@flow-state-dev/app` | `fsdev`, `workforce`, `ui` | **New package** ([D2](DECISIONS.md#d2)) |
| `resolveScopes`, `dataDir` | Kit `directory` (`core/src/kit/define-kit.ts:258`) | **New**: a kit folder is one path; scopes are the order FIX-3166 walks |
| Settings and keys APIs | Teammates' `settings.ts`, `env-file.ts` | **Extracted** |
| The UI slot value | `slot.keyed`, `slot.list` (`define-kit.ts:98`) | **Reuse**: a schema, not a slot kind |
| Fill loading | Views (`defineView`) | **Reuse**: fills reach the page through a view |
| `bundleEntry`, the one bundler | #6285's `buildKitScreens` (esbuild); `main` has none | **Extracted**, widened to a `node` platform for FIX-3166's `kit/` |
| Plugin settings page | Teammates' `SettingsScreen` | **New** component; the screen mounts it |

| The debt | |
|---|---|
| **Removes** | Teammates' host copy, fsdev's second app host, `.fsdev/`, the repository `.gitignore` line coding runs need, `defineScreens` |
| **Adds** | One package, a names module in core, a glossary entry or two |
| **Leaves** | Teammates' own env-variable overrides stay its own; config shared across apps waits for a second app |

**Net: down.** Two hosts become one, three folders become one, and the next app writes none of it.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** an app that is not Teammates
boots from the folder. If wrong: we extract a kit only one app has ever used.

**[The set's debt](#whats-already-here-and-the-debt), net down.** If wrong: the kit sits beside
Teammates' copy.

**Not put to you.** D1 to D4 are engineering calls inside your decisions of Dec 10: [D1](DECISIONS.md#d1)
the division · [D2](DECISIONS.md#d2) a new package · [D3](DECISIONS.md#d3) harness-manager's files
stay in the checkout, ignored by their own `.gitignore` · [D4](DECISIONS.md#d4) a UI slot is an
ordinary slot.

**Analysis:** not run in this dispatch ([Decisions → Analysis](DECISIONS.md#analysis)).

**Open:** one, for the coordinator: the epic-level block on FIX-3169 ([Decisions → Open](DECISIONS.md#open)).

Epic · 6 children and a closure · Teammates and plugins · Goal 1, validate through real usage
