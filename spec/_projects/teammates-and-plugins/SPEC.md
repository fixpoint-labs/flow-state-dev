# Teammates and plugins

**Spec** · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Teammates used to run only from a clone of this repository, and the only way to extend it was to
edit its code. Its own extension model (`kits/` copied and merged at every start, kit screens,
`teammates.json`, `.teammates/`) was built for Teammates alone, so the next FSD app would have
rebuilt all of it. This project ships Teammates on a shared model instead: a **kit** declares
extension points, a **plugin** is a folder that fills them, and an **app kit** gives every FSD app
a `.flow-state/` folder, settings, UI slots and a CLI. Teammates 1.0 wrapped on Dec 13, the app kit
and plugins on Dec 15, a smaller task API on Dec 19, and the workstream kit on Dec 29. Plugin
Builder is in flight, and so is a set of example plugins. Filed and not started: security, the
workstation layout, a coordinator that only routes, and Work Items, a draft that proposes to replace
the workstream kit and is not approved.

## The outcome

| | |
|---|---|
| **Winning when** | Someone installs Teammates without cloning this repository, starts it in any folder, and extends it by adding a plugin to that folder's `.flow-state/` or installing one shared as a folder, git URL or archive. No change to FSD or to Teammates' code, a fill the app has no slot for is reported, never lost, and before the person running the app trusts a folder, only its `settings.json` is read, and its commands never run ([PD-6](DECISIONS.md#pd-6)) |
| **The read** | Two counts that fall to a floor. Non-test, non-Markdown files under `packages/` that name `.fsdev`: 22 on `main` at `d3c23f73`, the baseline; 25 at `3f16e9d4` (2026-12-10); **6 at `5be00173` (2026-12-13), the floor**: core's refusal by name (`OLD_LAYOUT`, [PR-5](BUSINESS-RULES.md)) and five files that only contain the string (`fsdevSignIn`, `fsd.fsdev.config.mts`). No file reads or writes the folder. Command: `git grep -l -F '.fsdev' main -- packages ':!**/test/**' ':!**/tests/**' ':!**/*.test.*' ':!**/*.md' \| wc -l`. Hand-written convention-loader lines, non-test, in `workforce/src/loader` and the skills reader (`orchestration/src/skills/read-directory.ts`): 3,102 at the baseline; **1,521 at `fbcdc272` (2026-12-15), as plugins wrapped** ([FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166)) |
| **Now** | 1.0 is three epics, all done. Teammates 1.0 wrapped Dec 13, its clean-machine closure (FIX-3162) merged. The app kit wrapped Dec 15, its closure (FIX-3182) merged, with six known gaps carried outside it ([the plan](PLAN.md#carried-from-the-app-kit)). Plugins wrapped Dec 15, its closure FIX-3175 merged as [#6422](https://github.com/fixpoint-labs/flow-state-dev/pull/6422), with its gaps carried to owners ([the plan](PLAN.md#carried-from-plugins)). A smaller task API (FIX-3298) wrapped Dec 19, its closure FIX-3317 merged as [#6644](https://github.com/fixpoint-labs/flow-state-dev/pull/6644). The workstream kit (FIX-3307) wrapped Dec 29: its closing check FIX-3316 passed twice on real GitHub on Dec 23. **In an installed Teammates its Pull Request workstream stays off**: the reviewer plugin that turns it on (FIX-3353) moved to Work Items (FIX-3435) and is on hold. In flight: Plugin Builder (FIX-3161, FIX-3227 and FIX-3320 done, the PRs of FIX-3321 merged) and the example plugins (FIX-3381, none merged). Not started: the security epic (FIX-3249), the workstation layout (FIX-3271), a coordinator that only routes (FIX-3327), and Work Items, whose draft spec is in review and not approved |
| **Kill line** | The app kit is extracted from one app. If no second app arrives, it stays exactly what Teammates uses and nothing is designed ahead. Plugin Builder was the other half of this line, built only if hand-written plugins proved not enough; the owner queued its first issues on Dec 13, so the project does not close at 1.0 |

![The territory](figures/territory.svg)

Above the fence is how an app and a folder extend Teammates. The slot and kit machinery underneath
belongs to core and Workforce: this project adds a files option to it and moves where it writes.

## The epics — derived live 2026-12-29

| Epic | What it owns | State | Surface |
|---|---|---|---|
| [FIX-3151](https://linear.app/fixpoint-labs/issue/FIX-3151) · **Teammates 1.0** | The package and `teammates` command, Settings and restart, the server install behind a sign-in, Teammates on `.flow-state/` (FIX-3169), this repository's own install (FIX-3170), the closure (FIX-3162) | **done** 2026-12-13. Linear Done; all ten children Done, FIX-3158 closed as a duplicate. FIX-3236, FIX-3224 and FIX-3242 moved out of 1.0 by the owner | epic spec [#6281](https://github.com/fixpoint-labs/flow-state-dev/pull/6281), retained in [`specs/epics/FIX-3151/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3151) · closure [#6426](https://github.com/fixpoint-labs/flow-state-dev/pull/6426) merged, last child [#6444](https://github.com/fixpoint-labs/flow-state-dev/pull/6444) merged |
| [FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165) · **the app kit** | The UI slot kind and its build, the `.flow-state/` folder and scopes, `.fsdev/` replaced, plugin settings pages, the app CLI, absorbing `fsdev dev --app`, one sign-in on the app host. Children FIX-3176 to FIX-3181, closure FIX-3182 | **done** 2026-12-15. All build children Done, keys per install (FIX-3230, [#6451](https://github.com/fixpoint-labs/flow-state-dev/pull/6451)) included; FIX-3206 a duplicate, FIX-3204 canceled. Six known gaps carried outside it ([the plan](PLAN.md#carried-from-the-app-kit)) | epic spec [#6320](https://github.com/fixpoint-labs/flow-state-dev/pull/6320), retained in [`specs/epics/FIX-3165/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3165) · closure [#6478](https://github.com/fixpoint-labs/flow-state-dev/pull/6478) merged |
| [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) · **plugins, and slots filled from files** | A files option on `slot.*`, required fills, Workforce's conventions moved onto it, plugin folders and sharing. Children FIX-3171 to FIX-3173, FIX-3185, FIX-3190, closure FIX-3175 | **done** 2026-12-15. All six children Done; FIX-3153 canceled; plugin gate hardening (FIX-3225) moved to the security epic FIX-3249. Gaps carried to owners ([the plan](PLAN.md#carried-from-plugins)) | epic spec [#6319](https://github.com/fixpoint-labs/flow-state-dev/pull/6319), retained in [`specs/epics/FIX-3166/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3166) · closure [#6422](https://github.com/fixpoint-labs/flow-state-dev/pull/6422) merged; [#6498](https://github.com/fixpoint-labs/flow-state-dev/pull/6498) corrected its spec's controls row |
| [FIX-3167](https://linear.app/fixpoint-labs/issue/FIX-3167) · **Plugin Builder** | A teammate that writes a plugin into a staged copy, a diff you approve, restart with rollback, sandboxing designed; installing, exporting and managing plugins from inside Teammates (FIX-3227) | **in flight** since 2026-12-13. Linear Spec Approved. FIX-3227 Done, merged across [#6476](https://github.com/fixpoint-labs/flow-state-dev/pull/6476), [#6492](https://github.com/fixpoint-labs/flow-state-dev/pull/6492), [#6494](https://github.com/fixpoint-labs/flow-state-dev/pull/6494) and [#6495](https://github.com/fixpoint-labs/flow-state-dev/pull/6495). FIX-3320, skills for Plugin Builder, Done ([#6626](https://github.com/fixpoint-labs/flow-state-dev/pull/6626)). FIX-3161 Done. FIX-3321 reads In Review, though every PR of it merged 2026-12-19 (FIX-3161: [#6543](https://github.com/fixpoint-labs/flow-state-dev/pull/6543), [#6570](https://github.com/fixpoint-labs/flow-state-dev/pull/6570), [#6572](https://github.com/fixpoint-labs/flow-state-dev/pull/6572), [#6576](https://github.com/fixpoint-labs/flow-state-dev/pull/6576), [#6653](https://github.com/fixpoint-labs/flow-state-dev/pull/6653); FIX-3321: [#6636](https://github.com/fixpoint-labs/flow-state-dev/pull/6636), [#6650](https://github.com/fixpoint-labs/flow-state-dev/pull/6650)). FIX-3243 and FIX-3292 Backlog | epic spec [#6469](https://github.com/fixpoint-labs/flow-state-dev/pull/6469), amended in [#6477](https://github.com/fixpoint-labs/flow-state-dev/pull/6477), retained in [`specs/epics/FIX-3167/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3167) |
| [FIX-3249](https://linear.app/fixpoint-labs/issue/FIX-3249) · **one security model** | One security model for the app kit and Teammates: the security findings plugins deferred, plugin gate hardening (FIX-3225), the desktop window's guard (FIX-3253), what may start a coder (FIX-3358) | **not started**. Filed 2026-12-14, Linear Backlog, no epic spec yet | design draft [#6550](https://github.com/fixpoint-labs/flow-state-dev/pull/6550), open |
| [FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307) · **the workstream kit** | Workstreams as their own kit (`@flow-state-dev/workstreams`): milestones to a done that is checked, not declared, and progress anyone in the org can read; the Pull Request workstream; workgroups; the rollup; today's Workforce workstreams removed; Projects moved to `@flow-state-dev/projects`. Children FIX-3308 to FIX-3312, FIX-3315, FIX-3343, FIX-3352, FIX-3354, FIX-3355, FIX-3359, FIX-3360, closure FIX-3316 | **done** 2026-12-29. Linear Done; all thirteen children Done. The closure passed twice on real GitHub, 2026-12-23. It did not cover the reviewer plugin (FIX-3353), which moved to FIX-3435 with what is left of the check ([the plan](PLAN.md#carried-from-the-workstream-kit)) | epic spec [#6614](https://github.com/fixpoint-labs/flow-state-dev/pull/6614), retained in [`specs/epics/FIX-3307/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3307) · issue specs [#6685](https://github.com/fixpoint-labs/flow-state-dev/pull/6685) · children [#6687](https://github.com/fixpoint-labs/flow-state-dev/pull/6687), [#6688](https://github.com/fixpoint-labs/flow-state-dev/pull/6688), [#6690](https://github.com/fixpoint-labs/flow-state-dev/pull/6690), [#6691](https://github.com/fixpoint-labs/flow-state-dev/pull/6691), [#6693](https://github.com/fixpoint-labs/flow-state-dev/pull/6693), [#6695](https://github.com/fixpoint-labs/flow-state-dev/pull/6695), [#6696](https://github.com/fixpoint-labs/flow-state-dev/pull/6696), [#6701](https://github.com/fixpoint-labs/flow-state-dev/pull/6701), [#6724](https://github.com/fixpoint-labs/flow-state-dev/pull/6724), [#6732](https://github.com/fixpoint-labs/flow-state-dev/pull/6732), [#6735](https://github.com/fixpoint-labs/flow-state-dev/pull/6735), [#6736](https://github.com/fixpoint-labs/flow-state-dev/pull/6736), [#6740](https://github.com/fixpoint-labs/flow-state-dev/pull/6740), all merged · the closing check is on branch `fix-3316-closure`, not merged |
| [FIX-3298](https://linear.app/fixpoint-labs/issue/FIX-3298) · **a smaller task API** | Four model verbs (`tell`, a task, `askUser`, `askSession`), message boards, one `parent` field, the `waiting` status, open tasks only on a board. Children FIX-3299 to FIX-3303, FIX-3306, FIX-3318, closure FIX-3317 | **done** 2026-12-19. Linear Done; all eight children Done, FIX-3304 and FIX-3305 canceled. Its closure found one miss (F8), carried to FIX-3327 | epic spec [#6618](https://github.com/fixpoint-labs/flow-state-dev/pull/6618) merged 2026-12-17, retained in [`specs/epics/FIX-3298/`](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3298) · children [#6627](https://github.com/fixpoint-labs/flow-state-dev/pull/6627), [#6637](https://github.com/fixpoint-labs/flow-state-dev/pull/6637) to [#6643](https://github.com/fixpoint-labs/flow-state-dev/pull/6643), the D4 restore [#6654](https://github.com/fixpoint-labs/flow-state-dev/pull/6654), closure [#6644](https://github.com/fixpoint-labs/flow-state-dev/pull/6644), all merged · lessons [#6655](https://github.com/fixpoint-labs/flow-state-dev/pull/6655) |
| [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271) · **the workstation layout** | Teammates redrawn as a rail and two panels: pins, Inbox and ⌘K, plugin tabs on the rail. Children FIX-3272 to FIX-3279, FIX-3319 | **not started** in Linear (Backlog, filed 2026-12-16), but three children have shipped: see below | no epic spec yet · FIX-3272's spec [#6548](https://github.com/fixpoint-labs/flow-state-dev/pull/6548) and build [#6567](https://github.com/fixpoint-labs/flow-state-dev/pull/6567) merged 2026-12-17 · FIX-3278, pages and tabs from plugins, Done ([#6875](https://github.com/fixpoint-labs/flow-state-dev/pull/6875)) · FIX-3319, right-panel tabs from plugins, Done ([#6622](https://github.com/fixpoint-labs/flow-state-dev/pull/6622), [#6624](https://github.com/fixpoint-labs/flow-state-dev/pull/6624)) |
| [FIX-3327](https://linear.app/fixpoint-labs/issue/FIX-3327) · **a coordinator that only routes** | The Teammates chief of staff moved onto Workforce's coordinator flow, whose routing step can only file (a task, `askUser`, `askSession`, `tell`), so work goes out as a task by construction. From FIX-3298's closure miss F8 | **not started**. Filed 2026-12-18, Linear Backlog, no children | no epic spec yet |
| [FIX-3381](https://linear.app/fixpoint-labs/issue/FIX-3381) · **example plugins** | Sixteen Teammates plugins, and those added since, each a folder in `examples/plugins/` with its own pull request | **in flight** since 2026-12-23. Linear In Development; none is merged, and only the owner merges them | no epic spec: the owner waived it on 2026-12-22 |
| [FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435) · **Work Items** · *draft, not approved* | *Proposed:* one shared record that holds a piece of work's status, so a task or session can end without ending the work. It would replace the workstream kit. Holds FIX-3353, the reviewer plugin, On Hold | **not started**. Filed 2026-12-27, Linear Backlog. Its spec is a draft in review; until the owner approves it, the workstream kit stands | draft epic spec [#6974](https://github.com/fixpoint-labs/flow-state-dev/pull/6974), open · FIX-3353's spec [#6797](https://github.com/fixpoint-labs/flow-state-dev/pull/6797) and build [#6914](https://github.com/fixpoint-labs/flow-state-dev/pull/6914), drafts on hold |

5 done · 2 in flight · 4 not started. Multi-session conversations
(FIX-3168) is a backlog issue, not an epic: it is in [the plan](PLAN.md#what-is-deliberately-not-next).

```mermaid
flowchart LR
  K["FIX-3165 · the app kit"] -->|"the folder and its scopes"| P["FIX-3166 · plugins"]
  K -->|"the folder, UI slots, settings, CLI"| T["FIX-3151 · Teammates 1.0"]
  P -->|"plugin folders, slots from files"| T
  K -->|"the build, the shared-library list"| B["FIX-3167 · Plugin Builder"]
  P -->|"plugins, required fills"| B
  H["FIX-3130 · hooks · merged"] -.->|"slot.hooks, kit fills"| P
  P -->|"deferred security findings, the plugin gate"| S["FIX-3249 · one security model"]
  A["FIX-3298 · a smaller task API"] -->|"askUser's no-task question, message boards"| W["FIX-3307 · the workstream kit"]
  A -->|"the four verbs"| C["FIX-3327 · a coordinator that only routes"]
  W -.->|"the reviewer plugin, what is left of the closing check"| I["FIX-3435 · Work Items · draft"]
  P -->|"the plugin folder"| X["FIX-3381 · example plugins"]
  L["FIX-3271 · the workstation layout"]
  classDef done stroke-width:2px
  classDef draft stroke-dasharray:5 4
  class T,K,P,A,W done
  class I draft
```

Teammates 1.0 took the folder, UI slots and plugin folders from the other two. All three are done,
and Plugin Builder is building on the same pieces. The security epic takes what plugins deferred.
A smaller task API is done, and the workstream kit, done too, was built on it: it asks a person
through `askUser`'s no-task `question` kind, and its workgroups (FIX-3311) are message boards with
more than two members. The coordinator that only routes files work with the four verbs. Work Items
is dashed because it is a draft: it takes what the kit left, and proposes to replace the kit. The
workstation layout stands alone until a spec names a dependency.

**Status that disagrees.** FIX-3271 reads Backlog in Linear with no epic spec, yet its child FIX-3272
had its spec and build merged on Dec 17 and still reads In Review, and FIX-3278 and FIX-3319 are Done. In Plugin
Builder, FIX-3321 reads In Review with every PR of it merged on Dec 19. Not inferred
either way; each epic's owner reconciles it. FIX-3435's spec
predates the closure's result and still says FIX-3316 has not run. The three 1.0 epics and FIX-3298 read
Done in Linear and their closures are merged; FIX-3307 reads Done on a closing check that ran from an
unmerged branch. FIX-3227 shipped as plugins wrapped, but it is Plugin Builder's child in
Linear and is counted there. The desktop app shipped for macOS on Dec 15
(FIX-3156); Windows and Linux (FIX-3228) and FIX-3234 are Backlog and sit in no epic. FIX-3174, the optional `agents` and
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
