# FIX-3167 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above either child: what was chosen, what lost, and what each locks in. Two are the
sign-off, and one fork is open for the owner. The owner set three things on 2026-12-13 in
FIX-3161 and FIX-3227, and these cards build on them without reopening them: Plugin Builder
writes **plugins**, it ships **on by default**, and the operator **approves a diff**.

## The tree

```mermaid
flowchart TD
  E["FIX-3167"] --> D1["D1 · two children and a closure, now"]
  D1 -.->|"rejected"| X1["Plugin Builder alone · the commands are enough"]
  E --> D2["D2 · one way in · staged, shown, add, restart, put back"]
  D2 -.->|"rejected"| X2["Plugin Builder writes into plugins/ and applies itself"]
  E --> O["Open · safely means reviewed and reversible, or contained?"]
  O -.->|"recommended"| O1["reviewed and reversible now · containment its own epic"]
```

<a name="d1"></a>
## D1 · Plugin Builder and in-app install are worth two children and a closure, now

| | |
|---|---|
| **Instead of** | Plugin Builder alone, with install and share left to the `add`, `pack` and `share` commands |
| **Because** | A plugin that only the terminal can hand on does not reach the desktop app (FIX-3156), which has no terminal, and nothing proves a builder's plugin travels |
| **Locks in** | FIX-3227 waits for FIX-3161's apply path. A collapse trigger: if FIX-3227 needs an apply path of its own, the division is wrong |

**What would change my mind:** the desktop app slips past this epic and nobody else asks for
in-app install. Then FIX-3227 leaves the set and joins FIX-3156.

![D1 trade-off: two children and a closure, chosen, beside Plugin Builder alone; decided by whether a plugin can travel without a terminal](figures/d1-worth-it.svg)

It comes down to the desktop app: without a screen, a plugin travels only through a terminal.

<a name="d2"></a>
## D2 · One way in: staged, shown, approved, enabled by `add`, restarted, put back on a failed start

| | |
|---|---|
| **Instead of** | Plugin Builder writing straight into `plugins/<name>/` and applying through its own check and restart, as #6297's `applyKits` did |
| **Because** | The enable binds the bytes shown (FIX-3166 ER-3). A tool that writes in place either breaks that binding or needs a second enable. Install from the screen needs the same steps, so a second path would appear by the second source |
| **Locks in** | Plugin Builder stages outside `plugins/`, and applies by packing the staged tree and handing it to `addPlugin`, whose `allow` is the operator's yes on the diff. FIX-3191's last-good record grows the start's plugin enables. A change lands one restart later than a direct write would |

**What would change my mind:** a plugin source that `addPlugin` cannot take as an archive or a
git address. Then the source joins `addPlugin`, not a second path beside it.

![D2 trade-off: one way in, chosen, beside writing into plugins/ and applying itself; decided by the hash enable](figures/d2-one-way-in.svg)

It comes down to the enable: writing in place breaks the hash binding, or doubles it.

<a name="open-containment"></a>
## Open · "Safely": reviewed and reversible now, or contained?

- **Plain terms.** A plugin is code that runs inside Teammates with your computer account's
  rights. It can read the install's keys and your files and reach the network, as Teammates can.
  Plugin Builder writes that code. Your yes on the diff is what lets it run, and nothing else
  limits it.
- **The trade-off.** *Reviewed and reversible* ships with this epic: nothing runs before your
  yes, only your own message can lead to one, and a start that fails puts itself back. Its cost:
  a yes on code you skimmed grants it your full rights. *Contained* runs each plugin in its own
  locked-down process, so a yes grants less. Its cost: every plugin hook and tool calls across a
  process line, the kit format changes for every app, and it is an epic larger than this one. The
  coding agents Teammates already runs are not contained either (FIX-3151).
- **My recommendation:** reviewed and reversible now, with containment designed below and filed
  as its own epic when the trigger fires.
- **What would change my mind:** plugins from people you don't know, through a catalogue or a
  shared link, or the people you show this to not reading a diff before saying yes.
- **What being wrong costs:** if contained was right, a plugin you approved can read the keys in
  the install's `.env` until you turn it off. If reviewed was right and we contain anyway, the
  builder waits months for a boundary nobody asked for.

**Designed here, not built.** Node's permission model (`--permission` with file, child-process
and worker allow-lists) applies to a whole process, so code inside Teammates' process cannot be
held to less than Teammates. A contained plugin runs in a child process started with those
flags, its folder readable and nothing else; its kit's hooks and tools answer over a channel,
and its UI fills already run in the page. Keys stay with FIX-3229's proxy. The plugin folder,
`plugin.json` and the hash enable do not change; the kit's install contract does.

![Open fork: reviewed and reversible, recommended, beside contained plugin code; decided by what a yes grants](figures/open-containment.svg)

It comes down to what a yes grants, against a process line through every hook and tool.

## Who owns what

![Who owns what: eight rules by three issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Nothing runs before the yes, and the yes enables exactly what it saw.** Plugin Builder writes a staged copy outside `plugins/` and outside every path a start reads. The kit bundle is built before the diff, so the diff's tree hash is the hash `addPlugin` records. A write after the yes voids it. The check that loads the code runs only after the yes, in a child process | FIX-3161 · FIX-3227 uses for its show step | The closure, leg a's marker |
| ER-2 | **One way in** ([D2](#d2)). Every in-app enable is `addPlugin` (FIX-3173); every restart is the admin flow's `restart`. Off is a dropped enable, which start already reads as not enabled. No second enable record, apply path or restart | FIX-3161 · FIX-3227 uses | Each spec review |
| ER-3 | **A failed restart puts back the last good start's plugins, once,** with its settings: FIX-3191's record extended to the plugin enables and the trees they name. A cold start is never undone, as FIX-3191 says | FIX-3161 · FIX-3227 uses | The closure, leg b |
| ER-4 | **Only the operator, on a trusted folder, from their own message.** The operator comes from the verified principal (BP-031), as the admin flow checks it. Plugin Builder applies only on a turn the operator's own message started; text in a page, a reply or a task applies nothing | FIX-3161 · FIX-3227 uses the admin check | The closure's control |
| ER-5 | **Plugin Builder's reach.** Its tools write only the staged copy of a plugin it made, confined by `createHostPlace`. No shell, git or network. Never Teammates' code, settings, keys, the trust record, or another plugin: to change one it didn't make, it copies it under a new name | FIX-3161 | FIX-3161's spec review |
| ER-6 | **No package install.** A plugin's code is bundled against the host's libraries; `add` copies bytes and drops `node_modules`. Neither child runs `npm`, `pnpm` or an install script, so FIX-3242 needs nothing from this set. An import the bundle cannot resolve fails with a named error | FIX-3161 · FIX-3227 uses | The closure's gap sweep |
| ER-7 | **Platform-neutral.** Paths through `node:path` and `node:os`, no shell strings, no macOS-only locations. Opening or dropping a pack on the desktop window is FIX-3156's, calling FIX-3227's install action | FIX-3227 · FIX-3161 uses | Each spec review; CI on Linux |
| ER-8 | **One view to approve a plugin tree.** Plugin Builder's diff and the screen's install both show a tree before it is enabled; an install is a diff with no base | FIX-3161 · FIX-3227 uses | FIX-3227's spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The last-good record | FIX-3161, FIX-3227, and FIX-3191's code | 3161 extends it once; 3227's restart uses it unchanged |
| The approve view | FIX-3161 and FIX-3227 | 3161 builds it; 3227 shows an install in it (ER-8) |
| The Plugins page | FIX-3227 and FIX-3180's page | 3227 adds actions to the one page; a Plugin Builder plugin is listed like any other |
| The install action | FIX-3227 and FIX-3156 | The desktop's open and drop call it; no second install in the shell |
| The gate's kit import | This set and FIX-3225 | FIX-3225 item 4 stays FIX-3166's; ER-1 keeps Plugin Builder out of `plugins/`, so no new window opens |

## Decided in review, recorded so no child reopens them

- **Where a Plugin Builder plugin lands: the folder's `.flow-state/plugins/`,** as FIX-3161 says
  and as `add` defaults; the person's own `~/.flow-state/plugins/` when they ask for it to be
  theirs, on a one-person install (on a server for many, `add` refuses the user scope). That
  keeps the standing call: each person can add their own on top of the shared base.
- **Plugin Builder changes only plugins it made** (ER-5). Editing a friend's plugin in place
  breaks what `share` hands on and the hash the person enabled. *Would change:* the owner wants
  in-place edits of any plugin.
- **The desktop's open and drop are FIX-3156's.** FIX-3156's own description claims them; FIX-3227
  ships the screen and the action both use. The closure proves the browser.
- **The children start once this spec merges.** The epic description held them until FIX-3165 and
  FIX-3166 landed their folder and slot pieces; every piece consumed here is Done on `main`.
- **FIX-3161 blocks FIX-3227** in Linear, for ER-3. Both are specced in parallel.

## What the end-state POC showed

None built. #6297 already ran the hardest part (a builder's tools, the user-turn gate, a check
in a child process) end to end on the kit model, and D2 composes the rest from code on `main`.

## Analysis

### Analysis — FIX-3167 epic spec · 2026-12-13 · watermark 2026-12-13

**Verdict:** Right approach, with changes — the changes are folded (D2, ER-3, ER-8).

Run inline by the author: this dispatch had no sub-agent tool, so the analyst was not
independent. Re-run it fresh before the gate if the coordinator can.

1. Reuse — `addPlugin`, `packPlugin`, `sharePlugin`, `enablePlugin` (reuse); FIX-3191's last-good
   (extend); `listPlugins` and the settings page (extend); `createHostPlace` (reuse); start's
   gate (reuse, in a child). Nothing treated as new has an existing piece.
2. Prior art — VS Code extensions run in a separate extension host process, not contained, and
   lean on a marketplace and trust prompts; Claude Code asks for folder trust once and runs
   hooks with full rights. Both choose reviewed over contained, the open fork's recommendation.
3. Other shapes — one issue (Plugin Builder writes and installs) loses: install from a file is
   not Plugin Builder's job. Plugin Builder as a coding task loses: a branch and a PR for a
   folder that is not a repository.
4. New factors — FIX-3230 (keys per install), FIX-3242 (install scripts), FIX-3225 (gate gaps),
   FIX-3228 (desktop on Windows and Linux): ER-6, ER-7 and the seams carry them.
5. Necessity — FIX-3227 is the weakest child; D1 keeps it on the desktop app's need.
6. Ergonomics — the person meets one new thing, a diff to approve. No new framework term.
7. Concerns — a yes on code grants full rights; the open fork.

| Finding | Objective | Changes the approach? | Disposition |
|---|---|---|---|
| The rollback covered settings only; a builder's plugin could keep the app down | 7 | Yes | Folded: ER-3 |
| Two "show before enable" views would appear | 1 | Yes | Folded: ER-8 |
| Writing in `plugins/` breaks the hash enable | 3 | Yes | Folded: D2, ER-1 |

## How it got here

- **Drafted (Dec 13)** — two children and a closure under one outcome. FIX-3243 filed as the
  closure; FIX-3161 blocks FIX-3227. One fork open.

**Open: one** — [reviewed and reversible, or contained](#open-containment).
