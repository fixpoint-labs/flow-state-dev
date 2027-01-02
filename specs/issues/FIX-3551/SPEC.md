# FIX-3551 · Discover plugins on the Plugins screen, and keep installed ones up to date

**Spec** · [Decisions](DECISIONS.md)

## Who feels it, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants to know what plugins there are** | Reads the repository's `plugins/` folder, if they know it exists | Opens Plugins → *Discover* and sees each one with its icon, name, what it does and its version |
| **wants one of them** | Packs it, or is sent a file, then picks that file | Presses *Install*. Several wait together and go in with one approval and one restart |
| **pulls a new version and restarts Workstation** | Stays on the old version until they install a new file by hand | Is on the new version. The Plugins screen says what was updated |
| **pulls a version that asks for a new key or library** | Same | Stays on the version they have. The row says what the new one asks for, and waits for their yes |
| **had Plugin Builder change their copy** | Nothing says a newer version exists | Keeps their copy. The row says *Changed here* and offers the newer version, saying that it replaces their changes |
| **wants one plugin left alone** | n/a | Turns off *Update automatically* in that plugin's panel, and still sees when a newer version is there |

## The goal, and how we'll know it's met

**Someone running Workstation from a checkout can see and install every plugin in the `plugins/` folder, and after a `git pull` and a restart runs the new versions of those they installed, except any copy that was changed.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "automatically load an index of all plugins in our /plugins folder and make them available to install", and "automatically update them as new versions come available through git pull", "per plugin, on by default", off once Plugin Builder changes the installed copy |
| **Smaller, and rejected** | A list with an Install button and an *update available* mark. Each new version would still be a click per plugin: 4 are in the folder, and about 25 more are in open pull requests |
| **Bigger, and not this issue's** | The same for someone with no checkout (npm or the desktop app). FIX-3399 owns it |
| **Not done if** | A new plugin folder needs registering somewhere · the page shows the new version but the old code runs · a changed copy is overwritten · an update takes a new key without a yes |

```mermaid
flowchart LR
  I["a scratch checkout with its own plugins folder"] --> N["install from Discover in a browser"]
  N --> G["a real git pull brings new versions, then a restart"]
  G --> R["read each plugin's own page"]
  R -->|"the plain one is new; the changed one and the new-key one are not"| P["PASS · goal met"]
  C["control · every newer version goes in"] -.-> G
  R -.->|"under the control"| F["must FAIL · the changed copy was overwritten"]
```

The check reads the words each plugin's running page draws, never the version number on the Plugins screen.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/plugins-follow-the-checkout/` · no model · headless browser · run by the implementer at completion, verdict in the implementation PR |
| **Signal** | `plain-updated`: its page draws the new version's words. `changed-kept`: a copy changed by an applied Plugin Builder draft still draws its own. `switched-off-kept`: so does one with *Update automatically* off. `asks-first`: the one whose new version adds a key draws the old words, and its row names the key. `found`: a plugin that the pull added is on Discover. `broken-goes-off`: with an update whose code throws at start, Workstation is up, that plugin is off, and its row says why |
| **Input** | Small plugins in a scratch clone, named to the host by an in-process override, each below the pulled version, or *never older* would hide a miss. Other names and words must pass too. Package tests cover the real choice of folder, and each other stop: changed libraries, an install script, `flowState.workingRoot`, and a copy installed from a file. Two more start from a file copy at `1.0.0` (other files, a second build) and at `2.1.2` with `1.0.0` in the folder: neither changes by itself, both are offered `1.0.0`, and after the switch `1.0.1` goes in by itself. One more covers a recovery start: it installs no updates, and a plugin the failed restart updated is off and not marked *Changed here*. Each must fail with its rule removed |
| **Anti-game** | Don't assert on the enable record, the listing or the version shown. All three can be right while the old code runs |
| **Control that must fail** | `GOAL_CONTROL=update-anything` must fail `changed-kept`, `switched-off-kept` and `asks-first`. Today's `main` must fail `found`. `broken-goes-off` must fail when the update's code doesn't throw |

## What changes

![The Plugins screen before and after. Before: one list of installed plugins and a button that takes a file. After: an Installed tab whose rows say Updated, Changed here or Needs your OK, and a Discover tab of cards with Install buttons](figures/plugins-screen.svg)

The left is today. On the right, the same screen has two tabs, and each installed row says where it stands against the folder.

There is no index to keep: *Discover* is the folder, read when the page asks: each manifest and icon, not every file. A plugin's author does one thing, which they do today:

```diff
  // plugins/budget-keeper/package.json
- "version": "1.5.0",
+ "version": "1.6.0",
```

A new CI check fails a pull request that changes a plugin's shipped files without raising its version, or leaves its built `kit/bundle.mjs` behind its source. Without that, a forgotten version is an update nobody gets.

**Docs:** extend `apps/docs/docs/reference/plugins.md` (*The Plugins screen*, *Enabling and loading*) and the plugin section of the Workstation starter page (`catalog/starters/teammates.md`), at release. `docs/architecture/kits.md` and `docs/objectives.md` change with the code. No new page.

## How an update gets in

```mermaid
flowchart LR
  P["git pull"] --> F["plugins folder, beside Workstation's code"]
  F --> S["Workstation starts"]
  S --> Q{"newer, unchanged here, switched on, asks for nothing new?"}
  Q -->|"yes"| A["addPlugin swaps it in"]
  A --> L["plugins load; one that stops the start is turned off, as today"]
  Q -->|"no"| W["the row says why, and offers it"]
```

Updates happen at one moment, before any plugin loads. If a new version then stops the start, that plugin is turned off and its row says why, as for any plugin today. Its settings and data stay, and the row offers the next version.

## What stays as it is

- Installing from a file or a git address, and the approval it takes. Only this folder's plugins update by themselves.
- A plugin's settings, data and on/off state. An update touches its files only.
- A plugin linked in developer mode. It already runs from its source folder.
- Which folder: the one in the checkout Workstation itself runs from, never the project it is opened on. With no such folder, there is no Discover tab. With several checkouts, a copy follows only the one it was installed from.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `plugins` · `addPlugin`, which swaps a tree in whole or not at all | **Builds on.** Every install and update goes through it |
| `app-kit-admin` · the one preview slot, the batch and its one approval | **Extends.** A plugin named from the folder is a fourth thing to stage |
| `app-folder-trust` · each enable's hash and source | **Extends.** They already tell an unchanged copy from a changed one. The per-plugin switch joins them |
| `startPlugins` and the restart's put-back | **Builds on, unchanged.** They turn off a plugin that stops the start. Neither restores files, and this doesn't either |
| `packPlugin`'s rule for which files ship | **Builds on.** The folder holds more than ships |
| FIX-3173, FIX-3227 and the project's PD-6 (#6318): nothing is enabled until the operator approves its hash | **Amended** by [D1](DECISIONS.md#d1), for plugins from Workstation's own checkout only. PD-6 still holds for a project folder's `.flow-state/plugins`. If D1 is signed, PD-6 gets one line saying so |
| `docs/objectives.md`: no "plugin registry, marketplace or discovery service" | **Kept.** This lists our own folder. The line will say so |
| Anything else that updates a plugin | **None.** Searched `update`, `newer`, `semver`, `latest` in `packages/app` and `packages/workstation` |

| Adds | Existing piece considered | Why it doesn't fit, or how it is composed |
|---|---|---|
| One module for plugins a folder offers: what is there, the files that ship, and how each compares with the installed copy | `app-kit-admin`'s plugin list, `packPlugin`, `buildDraft` | The list covers installed plugins only, and packing writes into its source folder. The module shares `packPlugin`'s file rule and `buildDraft`'s copy step. Discover, the rows and the update step all ask it, so D1's rule exists once |
| The update step at start | `startPlugins` | That reacts to a failed start. This runs once before it, and calls `addPlugin` |
| One record per plugin beside its enable: updates on or off, and the checkout it came from | The enable, and `trust.json`'s `broken` list | An enable is rewritten by each install and deleted by each turn-off. The record takes `broken` in, so there is one list and not three |
| The version and bundle check in CI | None. Searched `scripts/` and the workflows | Nothing checks `plugins/` today |

| The debt | |
|---|---|
| **Removes** | The separate `broken` list |
| **Adds** | One way for plugin code to be enabled without a yes. Permanent by design, and limited to this folder |
| **Leaves** | No checkout, no Discover (FIX-3399) · an upload's code can't be read before approval (FIX-3263) |

**Net: up, slightly.** One new path to an enabled plugin, through the existing installer.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** from a checkout only. If wrong: desktop and npm users see no difference until FIX-3399.

**[The debt](#whats-already-here-and-the-debt), up slightly:** one path that enables plugin code without a yes. If wrong: the security model map (#6550) has an exception to explain, and that is where it goes.

1. **[D1](DECISIONS.md#d1) · A new version from the folder goes in without asking, unless it asks for something new.** If wrong: plugin code runs that nobody looked at on that machine, and it can read keys and files it never declared.
2. **[D2](DECISIONS.md#d2) · Updates go in when Workstation next starts; it never restarts itself.** If wrong: a Workstation left running for a week is a week behind.
3. **[D3](DECISIONS.md#d3) · A plugin you installed from a file joins with one click, then updates itself.** If wrong: one extra press of *Update all*, once.

**Open: none.** Number 1 is the one to weigh.

Feature · `app` + `workstation` + `scripts` · medium · no epic
