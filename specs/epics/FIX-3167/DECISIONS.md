# FIX-3167 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above either child: what was chosen, what lost, and what each locks in. Two are the
sign-off, and one fork is open for the owner. The owner set three things on 2026-12-13 in
FIX-3161 and FIX-3227, and these cards build on them: Plugin Builder writes **plugins**, it ships
**on by default**, and the operator **approves a diff**.

## The tree

```mermaid
flowchart TD
  E["FIX-3167"] --> D1["D1 · two children and a closure, now"]
  D1 -.->|"rejected"| X1["Plugin Builder alone · the commands are enough"]
  E --> D2["D2 · one way in · stage, show, Apply, add, restart, put back"]
  D2 -.->|"rejected"| X2["Plugin Builder writes into plugins/ and applies itself"]
  E --> O["Open · safely means reviewed and reversible, or contained?"]
  O -.->|"recommended"| O1["reviewed and reversible now"]
```

<a name="d1"></a>
## D1 · Plugin Builder and in-app install are worth two children and a closure, now

| | |
|---|---|
| **Instead of** | Plugin Builder alone, with install and share left to the `add`, `pack` and `share` commands |
| **Because** | The owner needs import and export to test plugins now. A plugin that only the terminal can hand on does not reach the desktop app (FIX-3156), which has no terminal, and nothing proves a builder's plugin travels |
| **Locks in** | FIX-3227 goes first (the owner, 2026-12-13: he needs import and export to test plugins), and it builds what both use: Apply, the approve view and the put-back. FIX-3161 waits for it. A collapse trigger: if FIX-3161 needs an apply path of its own, the division is wrong |

**What would change my mind:** once import and export are in the app, nobody asks Teammates to
build a plugin. Then FIX-3161 leaves the set and the epic wraps on FIX-3227.

![D1 trade-off: two children and a closure, chosen, beside Plugin Builder alone; decided by whether a plugin can travel without a terminal](figures/d1-worth-it.svg)

It comes down to the desktop app: without a screen, a plugin travels only through a terminal.

<a name="d2"></a>
## D2 · One way in: stage, show, Apply, enable by `add`, restart, put back on a failed start

| | |
|---|---|
| **Instead of** | Plugin Builder writing straight into `plugins/<name>/` and applying through its own check, chat yes and restart, as #6297's `applyKits` did |
| **Because** | The enable binds the bytes shown (FIX-3166 ER-3). A tool that writes in place breaks that binding or needs a second enable, and install from the screen needs the same steps |
| **Locks in** | Plugin Builder stages outside `plugins/` and builds the kit with `bundleEntry` alone; nothing imports the bundle. It writes `plugin.json`'s `config` itself, as data (FIX-3166 ER-6's "written by hand"), so the hash covers it and no code computes it; the start's plugin load refuses a `config` that doesn't match `kit.configSchema`. FIX-3227 builds the one action, **Apply**: preview stages and hashes a tree where no start reads, and Apply takes only that hash, through `add`'s own install step. The screen's install and Plugin Builder's diff page both call Apply, under the operator check; Plugin Builder's call carries its staged folder, with no pack and no rebuild, so the hash enabled is the hash shown. Plugin Builder has no apply tool. The order: the last good start's ready, where the restart parent copies this app's enables; Apply, which enables; the supervised restart, which is the check; on failure, the parent restores its copies, which drops Apply's enable ([ER-3](#who-owns-what)). There is no separate check before the enable |

**What would change my mind:** a plugin source `addPlugin` cannot take. Then the source joins
`addPlugin`, not a path beside it.

![D2 trade-off: one way in, chosen, beside writing into plugins/ and applying itself; decided by the hash enable](figures/d2-one-way-in.svg)

It comes down to the enable: writing in place breaks the hash binding, or doubles it.

<a name="open-containment"></a>
## Open · "Safely": reviewed and reversible now, or contained?

- **Plain terms.** A plugin is code that runs inside Teammates with your computer account's
  rights. It can read the install's keys and your files and reach the network, as Teammates can.
  Plugin Builder writes that code. Pressing Apply on the diff is what lets it run.
- **The trade-off.** *Reviewed and reversible* ships with this epic: nothing runs before Apply,
  only the operator's button applies, and a start that fails puts itself back. Its cost: Apply on
  a skimmed diff grants full rights. *Contain the tools only* runs a plugin's tool bodies in a
  child process started with Node's `--permission` flags, while its hooks and screens stay in
  Teammates; the model's most-used reach is fenced, at the cost of a process call per tool use.
  *Contain all plugin code* fences hooks too, changes the kit format for every app, and is an
  epic larger than this one. Figma contains plugin code with no network by default; Letta runs
  agent-written tools in an E2B sandbox. The coding agents Teammates already runs are not
  contained (FIX-3151).
- **My recommendation:** reviewed and reversible now. When the trigger fires, contain the tools
  first.
- **What would change my mind:** plugins from people you don't know, through a catalogue or a
  shared link, or people pressing Apply without reading the diff.
- **What being wrong costs:** if containment was right, a plugin you approved can read the keys
  in the install's `.env` until you turn it off. If reviewed was right and we contain anyway,
  the builder waits on a boundary nobody asked for.

The containment design goes in a follow-up epic when this fork closes.

![Open fork: reviewed and reversible, recommended, beside containing tools only and containing all plugin code; decided by what Apply grants](figures/open-containment.svg)

It comes down to what Apply grants, against a process line through what is fenced.

## Who owns what

![Who owns what: five rules by three issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it. ER-5 to ER-7 moved to
[the child specs](#for-the-child-specs), since each binds one child.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **No plugin module is evaluated in any process before Apply, and the hash shown is the hash enabled.** [D2](#d2) is how | FIX-3227 · FIX-3161 uses | The closure, leg a's marker and hash |
| ER-2 | **One way in** ([D2](#d2)): one action, Apply, enables; every restart is the admin flow's `restart`; off is a dropped enable | FIX-3227 · FIX-3161 uses | Each spec review |
| ER-3 | **A failed restart puts back the allow file and settings as they stood just before the new child was spawned, except this app's enables, which come back as they stood at the last ready; once, and nothing the new child writes is kept.** The restart parent keeps its copies in its own memory ([the put-back](../../issues/FIX-3227/DECISIONS.md#put-back)). Each time a child reports ready (the last good start) it copies this app's enables; Apply runs later, in that serving child, so that copy never holds Apply's enable. After the old child has exited and before the new child is spawned, it copies every settings file and the whole allow file again, so every save and every trust grant made before the new child exists survives, from this app or another process. No copy is taken while the new child runs, so nothing it writes reaches them. After a requested restart, on any exit before ready, a signal, or no ready within a bounded timeout, the parent restores once and starts one more child: settings, folder trust and the set of folder entries from the spawn copy, this app's enables from the ready copy. So only writes made during the failing child's own life are undone: a trust grant it writes before it throws is dropped, and Apply's enable is dropped, so the next cold start does not load the plugin. **Enables are filtered by tree hash, not trees restored: a plugin replaced since the last good start comes back turned off and is named, and one whose tree is gone is dropped and named** (EM, 2026-12-13; FIX-3237 deletes the old copy once the enable succeeds). The parent writes the allow file back through the trust record's lock. FIX-3191's on-disk record still serves a failure the child catches itself, but it is never the source of a plugin put-back. A cold start is never undone | FIX-3227 · FIX-3161 uses | The closure, leg b, with a plugin that exits, one that hangs, and one that rewrites `last-good.*.json` and `trust.json` before it throws; after recovery `trust.json` has no enable for the failed plugin |
| ER-4 | **Only the operator, on a trusted folder, by the Apply action.** The admin flow's operator check, from the verified principal (BP-031). No tool, chat reply or page text applies anything. **Required proof:** every new admin action and route (Apply, preview, toggle, remove, export, and the upload route) joins the non-operator suite in `packages/app/test/admin.test.ts`, refused for another user, the operator's `userId` in another org, and another tenant | FIX-3227 · FIX-3161 uses | Each child's PR (the suite); the closure's control and its cross-principal pass |
| ER-8 | **One view to approve a plugin tree, with one Apply.** The screen's install shows a tree with no base; Plugin Builder's diff adds the base | FIX-3227 · FIX-3161 uses | FIX-3161's spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The restart parent | FIX-3227 and FIX-3156 (#6466) | 3227 adds start supervision (ER-3); 3156 adds a cooperative stop and a port report. One supervision path, whichever lands second builds on the first |
| The install step | FIX-3227 and FIX-3237 (#6464) | 3237's stage-and-swap is inside the install step both paths use; ER-3 keeps no replaced tree |
| The settings put-back | FIX-3227 and FIX-3240 | 3240 puts back only unchanged files; the enable restore follows the same rule |
| The approve view | FIX-3227 and FIX-3161 | 3227 builds it with no base; 3161 adds the base (ER-8) |
| The Plugins page | FIX-3227 and FIX-3180's page | 3227 adds `PluginsPage` to the app kit, linking each plugin's settings page; Teammates mounts it |
| Apply and the upload route | FIX-3227 and FIX-3156 | The desktop's open and drop post the pack's bytes to the upload route, never a path |
| The gate's kit import | This set and FIX-3225 | Item 4 stays FIX-3166's; Plugin Builder never writes in `plugins/` |

## For the child specs

Seeds, not rules. Each binds one child.

**FIX-3161**
- Tools write only the staged copy of a plugin it made, through `createHostPlace`: no shell, git
  or network; never Teammates' code, settings, keys, the trust record or another plugin. To change
  someone else's plugin, it copies it under a new name.
- It never writes `kit/bundle.mjs`. The host builds it from the source shown; the diff marks it
  derived, and it is hashed. Bundling takes no plugin-supplied bundler config.
- No separate check after Apply: `pluginKits` loads only enabled trees, so it cannot run first.
  The supervised restart is the check, and ER-3 undoes its failure.
- Apply joins the non-operator suite in `admin.test.ts` (ER-4).
- No package install: code is bundled against the host's libraries. An import the bundle cannot
  resolve fails with a named error. FIX-3242 needs nothing from this set.
- Ships with exactly the [three worker skills](#plugin-builders-skills), and the test that holds the set.
- Reuse: `scratchDiff` and `RunChanges` for the diff; `PluginShown` grows a base and
  `writeShown` renders it; `openBuiltInTeam` for the worker; Chief of Staff routes "change
  Teammates" here.
- Its diff page calls FIX-3227's Apply with the staged folder; it adds the base to FIX-3227's
  approve view.

**FIX-3227**
- Admin routes: preview, Apply, toggle, remove and export, and a separate upload route for
  pack bytes. All behind the operator check and the cross-site guard.
- `trust.ts` gains a writer that drops an enable, beside `enablePlugin`, under the same lock.
  Each enable records its source (a git address with no credential, or the pack's name), for
  "copy git address".
- `PluginsPage` in the app kit; Teammates mounts it.
- The put-back (ER-3) and its supervised start, in the restart parent, writing enables through
  `trust.ts`'s `updateRecord`. Not FIX-3191's on-disk record.
- Each of Apply, preview, toggle, remove, export, and the upload route joins the non-operator suite in
  `admin.test.ts` (ER-4). FIX-3161 adds no route; its diff page calls the same Apply.
- FIX-3214 (the screen shows a refused plugin as ready) lands before it or inside it.
- Export archives the enabled tree as it is, not through `packPlugin`, whose rebuild would
  change the hash. A tree that no longer matches its enable is refused.
- Platform-neutral: paths through `node:path` and `node:os`, no shell strings, no macOS-only
  locations. The desktop's open and drop are FIX-3156's.

**FIX-3243**
- Leg b runs four plugins: one throws on import, one exits, one hangs, one rewrites the records
  before it throws. After each recovery, `trust.json` has no enable for that plugin. Leg a's marker is written when the module first loads.
- A cross-principal pass: Apply, preview, toggle, remove, export, and the upload route, each refused for another user, org and tenant.
- Pin the installer for the packed install, or depend on FIX-3222.

## Decided in review, recorded so no child reopens them

- **Where a Plugin Builder plugin lands: the folder's `.flow-state/plugins/`,** as FIX-3161 says;
  the person's `~/.flow-state/plugins/` when they ask, on a one-person install. Per-person on a
  shared server is FIX-3232.
- **The yes is a button, not a chat reply** (EM, from the analysis on #6469). Injection is ruled
  out by how the pieces connect, and install and Plugin Builder share one Apply.
- **The desktop's open and drop are FIX-3156's.** The closure proves the browser.
- **The children start once this spec merges.** Every piece consumed is Done on `main`.
- **FIX-3227 blocks FIX-3161** in Linear (flipped 2026-12-13, the owner's order call).

<a name="plugin-builders-skills"></a>
### Plugin Builder ships with three worker skills

The owner, on #6469: the builder ships with a named set of skills that help it build good
plugins. Decided, not asked. Each skill is a folder beside the worker,
`packages/teammates/workforce/teams/teammates/workers/plugin-builder/skills/<name>/SKILL.md`, read
by Workforce's skill-folder convention (`readSkillFile`), so no other worker sees them. The worker
loads one with `loadSkill`, on by default for a worker that holds skills, and its instructions say
when. `WORKER.md` names none: the loader refuses `workerSkills:` there, since a worker's skills are
the folders it can see.

| Skill | The job it does for the builder | Built by |
|---|---|---|
| `plugin-manifest` | Lays out the plugin and writes `plugin.json`: name, version, host range, `required`, and `config` written by hand as JSON Schema that matches the kit's `configSchema` ([D2](#d2)). Fills a slot with files (a `WORKER.md`, a skill) before it reaches for code | FIX-3161 |
| `plugin-kit` | Writes `kit/index.ts`: one `defineKit` filling Teammates' slots with a tool, a hook or a tab. Imports only the host libraries and Node builtins, never writes `kit/bundle.mjs`, and fixes a bundling error the host's build names. Adapts `.agents/skills/create-block`'s block rules, not its repo layout or test steps | FIX-3161 |
| `plugin-review` | Before the diff is shown, reads the staged tree against the rules: only the staged copy changed, someone else's plugin copied under a new name, `config` matching `configSchema` in the source, no key or secret, every import one the host resolves. Then says in the diff's summary what the plugin can reach with the operator's rights, and that Apply is the operator's. Reads text only; imports nothing | FIX-3161 |

**Left out: writing and running the plugin's tests.** Running them evaluates plugin modules
before Apply, which ER-1 forbids, and the builder has no shell. The supervised restart is the
check ([D2](#d2)), so `write-block-tests` and `tdd` stay the repo's. No skill applies anything:
the builder still has no apply tool (ER-2, ER-4).

**Done when:** a test in `packages/teammates/test/` reads the built-in team's roster and fails
unless Plugin Builder's skill set is exactly `plugin-manifest`, `plugin-kit` and `plugin-review`.

## What the end-state POC showed

None built. #6297 ran a builder's tools end to end on the kit model, and D2 composes the rest.

## Analysis

### Analysis — FIX-3167 epic spec · 2026-12-13 · watermark 2026-12-12

The independent pass is [on #6469](https://github.com/fixpoint-labs/flow-state-dev/pull/6469#issuecomment-7681402017):
**right approach, with changes.** Folded: building through `pack` imported the bundle before
the yes (D2, ER-1); `addPlugin` takes the staged folder (D2); the yes is an admin action (ER-2,
ER-4, ER-8); ER-3 priced against the trust record, FIX-3237 and FIX-3240; the tools-only
containment option (Open). Recorded: the child-spec seeds above. The author's inline pass,
superseded, found the same rollback gap.

## How it got here

- **Drafted (Dec 13)** — two children and a closure. FIX-3243 filed as the closure; FIX-3161
  blocks FIX-3227. One fork open.
- **Review round 1 (Dec 13)** — Codex: packing imported plugin code before the yes, and a dead
  or hung child escaped the rollback. The analysis: Apply is an admin action, `addPlugin` takes
  the staged folder, ER-3 priced honestly, a middle containment option. Cursor: ER-5 to ER-7
  moved to the child specs.
- **Cursor security review (Dec 13)** — ER-3's put-back comes from the restart parent's memory,
  never a record the new child could write; ER-4 gets cross-principal tests as its proof. D2
  says the supervised restart is the check.
- **Gitar (Dec 13)** — the parent's copy is taken at each ready, not before the restart: a copy
  taken before the restart would already hold Apply's enable.
- **Reorder (Dec 13)** — the owner had FIX-3227 go first for testing. It now owns ER-1 to ER-4
  and ER-8 and blocks FIX-3161. ER-3 narrowed to enables only; its mechanism is unchanged.
- **The owner (Dec 14)** — Plugin Builder ships with three named worker skills, in Workforce's
  skill folders; running a plugin's tests before Apply is left out (ER-1).
- **Amendment (Dec 14)** — settings are copied after the old child exits and before the new
  one is spawned, enables still at each ready: Gitar found on #6472 that a settings copy taken
  at ready reverts an operator save made after it once a later restart fails, and on #6477 that
  a copy taken at the restart request loses a save made before the old child exits
  ([FIX-3227's put-back](../../issues/FIX-3227/DECISIONS.md#put-back)).
- **Amendment (Dec 14, security)** — the put-back restores the whole allow file from the ready copy,
  not only the enables: a failing child could otherwise call `grantTrust` and keep the grant
  (Cursor's security review of #6476). Then narrowed (Gitar on #6476): folder trust and folder
  entries come from a second copy taken after the old child exits and before the new child is
  spawned, so only writes during the
  failing child's life are undone, not legitimate grants made since the last ready.
- **Amendment (Dec 15, the owner)** — Plugin Builder's approve view may be drawn on a card in the
  conversation, not only on the Plugins screen: *"I think it should provide a custom card so that I
  don't have to navigate to an additional screen."* ER-8 and D2 hold as long as it is the same
  view (`PluginApproval`) and the same guarded stage and Apply, each pressed by the operator with
  the start secret; "Plugin Builder's diff page" above reads as that card. The model's turn still
  stages and applies nothing ([FIX-3161 D1](../../issues/FIX-3161/DECISIONS.md#d1)).
- **Amendment (Dec 15, the owner)** — Plugin Builder's work gets a check that it built nothing
  dubious: *"send data to a 3rd party or try to do something on the local machine that isn't
  desired."* Teammates' host reads the staged draft's code at stage, without evaluating it (ER-1
  holds), refuses code it can't read, and lists the rest on the approve view for a tick before
  Apply. That check is the gate; `plugin-review`'s summary above reads as the builder's stated
  intent beside it. The skill set stays three. Containment stays [open](#open-containment)
  ([FIX-3161 D4](../../issues/FIX-3161/DECISIONS.md#d4)).

**Open: one** — [reviewed and reversible, or contained](#open-containment).
