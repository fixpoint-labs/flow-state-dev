# FIX-3175 · Closure: a folder extends an app, and the loaders shrink

**Spec** · [Decisions](DECISIONS.md)

## Five teams, and the run that proves each

| A team that… | After this epic | Proved by |
|---|---|---|
| **writes a kit** | Puts `files` and a reader on a slot | Journey 1, and FIX-3171's goal check |
| **extends an app from a folder** | Adds a plugin with `add`, sees what it filled and skipped; a cloned repo waits to be trusted | The goal check (legs a and b) and journey 2 |
| **shares what they built** | Packs a plugin; a friend adds it from a folder, git or an archive | Leg a, and FIX-3173's goal check |
| **already keeps skills in `.agents/` or `.claude/`** | Not this epic's: the separate `agents` and `claude` kits (FIX-3174, [outside the epic](../../epics/FIX-3166/DECISIONS.md#decided-3174)) | Not run here. Those kits prove their own journey |
| **maintains the foundation** | Keeps one walk and one reader per convention | The count, and the sweep |

This is the epic's QA pass: one `main` commit, after every other child merges, run the way a
user would. It is the only child that proves the whole.

## The goal, and how we'll know it's met

**A folder extends an app with no code in the app. The app lists what the folder filled and
what it skipped. The foundation reads files with fewer lines than it does today.** (The epic's
goal, unchanged.)

| Is it the right goal? | |
|---|---|
| **The real need** | [FIX-3166's goal](../../epics/FIX-3166/SPEC.md#the-goal-and-how-well-know-its-met) |
| **Smaller, and rejected** | "Every child's goal check passed." Each passed alone, on its own commit; the gaps between them are what this run exists to find |
| **Bigger, and not this issue's** | Teammates on the layout (FIX-3169, FIX-3151's). The run uses a fixture host so it never waits on it |
| **Not done if** | The count has not gone down · a skipped fill has no report line · the report is missing with no terminal · a `readdir` or walk is outside the shared walk · a copy-and-merge reached `main` · an unenabled plugin or untrusted folder filled anything · a hostile `add` string started a process · one principal's user-scope worker loaded for another · a plugin `hooks/` file no flow runs has no report line · a required one, or a dead hook fill from code, lets the app start · a finding is open |

```mermaid
flowchart LR
  A["a fixture host on one main commit"] --> L1["leg a · add a plugin from a git URL · CLI"]
  A --> L2["leg b · add a plugin whose required fill has no slot"]
  A --> L3["leg c · two principals on a multi-principal host"]
  L1 --> R1["its worker answers · its unmatched fill is in the report"]
  L2 --> R2["the install fails and names the fill"]
  R1 --> P["PASS · and the count is lower"]
  R2 --> P
  L3 --> R3["the second principal's worker is not loaded"]
  R3 --> P
  A --> L4["leg d · a plugin's hooks/ files · and a code hook fill"]
  L4 --> R4["a misspelled or dead file is a report line · a required dead file and the dead code fill refuse startup"]
  R4 --> P
  C["control · the commit before FIX-3171"] -.-> F["must FAIL · no plugin is read"]
```

Legs a and b go through the CLI a user types, and every assertion reads `fsdev run` output with no
terminal attached, as CI sees it. Leg c does not go through the plugin CLI: it runs a task as each
principal on the multi-principal host. Leg d adds its plugin through the CLI as leg a does; every app's `createAppCli` has `add` built in.

## How we verify

The QA plan, in the order [`orchestration.md`](../../../docs/contributing/orchestration.md#the-closure-issue-every-epic-ends-in-qa) sets.

| 1 · The goal check | |
|---|---|
| **Goal check** | `goals/plugins/a-folder-extends-an-app/` · model n/a · on one pinned `main` commit · run by the closure worker · the report is a comment on this issue, and the closure PR's body when clean |
| **Signal** | `a:answers` the added plugin's worker answers a task. `a:report` stderr, with no terminal, lists the plugin's `ui/` fill as having no slot in the fixture app. `b:required` the install fails and names the required fill and the missing slot. `c:layered` on a single-user host, the working root's `.flow-state/` holds a base worker and the run's `$HOME/.flow-state/` the person's own: a task for the person's worker is answered by it, and the base worker is on the same roster. `c:shared-refusal` on a host declared multi-principal, `add <archive> --scope user` is refused, naming shared servers, and the next run serves no worker from that plugin. (Amended 2026-12-15: these replace `c:principal`, whose multi-principal isolation clauses moved to FIX-3232.) `d:hooks` a plugin's `hooks/` file for a point the slot does not take, and one for a point no installed flow declares, are each a line in stderr with no terminal, and the app starts; the fixture app's own code fill for a point no flow declares stops startup, naming the point. `d:required` in a run of its own, a plugin whose `plugin.json` marks that undeclared-point file `required` stops startup, naming the file, point and slot ([the epic's call](../../epics/FIX-3166/DECISIONS.md#decided-hooks-reader), ER-5; FIX-3171's `slot.hooks` reader, [#6349](https://github.com/fixpoint-labs/flow-state-dev/pull/6349) at `92ae0a9`, and FIX-3185, [#6352](https://github.com/fixpoint-labs/flow-state-dev/pull/6352) at `745aaad`) |
| **Input** | A fixture host under `goals/plugins/a-folder-extends-an-app/fixture/` with the workforce kit and no UI slot; its own worker in its own `workforce/`, built in: read once and filled in code under a root of its own, as Teammates fills its team, so the working root's `.flow-state/` is the one folder scope (amended 2026-12-15; FIX-3219). Every fixture repository sits beside the run's `$HOME`, never at or above it, which FIX-3169 refuses ([#6378](https://github.com/fixpoint-labs/flow-state-dev/pull/6378) at `34a9a64`). Leg a's plugin is served by a local git server over https. Leg c's `c:layered` host is single-user; its `c:shared-refusal` host runs `createAppCli({ principals: "multi" })`. A different plugin, or the same one from an archive, must pass too |
| **Anti-game** | Assert on the task's answer and on stderr. Never on a child's return value. Run on FIX-3165's real `resolveScopes({ workingRoot, principal? })`, with leg c's principal from the host's verified identity, not a hand-built array, so the seam is proven, not only agreed. Nothing in `add` is patched: a git remote has no public-address check (ER-7), so the local server is reached through its CA, as FIX-3173's goal does |
| **Control that must fail** | The `main` commit before FIX-3171 merged must fail `a:answers`. Leg b's plugin with `required` removed must install, so `b:required`'s failure comes from `required`. `GOAL_CONTROL=no-user-scope`, reading no user scope, must fail `c:layered` (amended 2026-12-15; replaces `shared-user-scope`). `d:required`'s plugin with `required` removed must start |

**2 · One journey per team the goal check does not walk**

- **Writes a kit:** a fixture kit with a `files` slot, filled from the user scope and a plugin.
- **Extends from a cloned repo:** open a fixture repo whose `.flow-state/` is not trusted. Only
  `settings.json` is read, each field marked with the TypeScript helper `trustedOnly` (the JSON Schema key `"x-fsd-trustedOnly": true`) is ignored ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101), merged in #6328 at `296060a`), and the report lists the
  folder. Trust it through `init`'s confirmation; the next start loads it. With `gitRepository: true`,
  `init`'s first commit holds only `.flow-state/settings.json` and `.gitignore` ([#6379](https://github.com/fixpoint-labs/flow-state-dev/pull/6379) at `c0aa26a`).
- **Shares:** type `pack`, then `add` the archive file it wrote; then change one byte and see
  "not enabled". `add` takes a file or a git remote, never an archive URL (the owner's call,
  2026-12-12; ER-7 as amended).
- **Maintains the foundation:** the lead measure, below.

**3 · Each child's own goal check**, re-run on the same commit: FIX-3171's
`goals/kits/slots-fill-from-files/`, FIX-3172's `goals/kits/one-kit-reads-many-folders/`, and
FIX-3173's `goals/plugins/pack-and-add/` (it calls the exported functions; leg a and the *Shares* journey
repeats it through the commands, as [its spec](../FIX-3173/SPEC.md) asks), and FIX-3185's case in `packages/engine/test/flowstate/kits.test.ts`, skipping any leg item 1 already walks.

**4 · The gap sweep**

- **Each coordination seam** in [the epic's table](../../epics/FIX-3166/DECISIONS.md#coordination-seams),
  exercised across both sides: the resolver, UI fills, settings (a plugin's `config` shows with
  its host-authority fields marked), bundling with `HOST_LIBRARIES`, the enable, trust, the CLI,
  `slot.*`, code beside a convention, the skills slot, the glossary.
- **The walk sweep:** no `readdir`, `opendir` or hand-written walk in the measured files outside
  the shared walk. It reads only top-level folders a slot reaches (FIX-3172), so an app's own
  `src/` has no report line and that is no gap; a plugin root keeps D3, as `a:report` asserts.
- **The security sweep:** each hostile `add` string (`-o…`, `file://`, an absolute path,
  `ext::`, `http://`) is refused and starts no process; an archive with a link or `..` is refused.
- **The lead measure:** the epic's command, against **4,032** on `d3c23f73e`, with the frozen list
  plus every file the set added; pack / add / share printed beside it.
- **The docs:** the *Plugins* page and the kits guide, followed as written, on the fixture host.
- **Every *not done if*** above, checked absent.

## What changes

![Each child proves its own piece on its own commit: the walk and report, Workforce on slots, plugins and sharing, and the dead code hook fill refused. The closure runs them all on one main commit, adds the goal check with the real resolver, leg d for hook fills, one journey per team, and the gap sweep across the seams, and files every finding as a child that blocks it](figures/what-changes.svg)

Left is what passes before the closure: each child alone. Right is what only this run proves.

**Docs:** no documentation impact of its own. It follows the docs the set published, as written.

## What stays as it is

- Every child's own goal check and its control: re-run, not rewritten.
- The run never chases another epic's merge. A check made stale is updated; a regression is filed.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The children's goal checks | **Re-run** on one commit |
| `goals/lib/module-patch` | **Not used.** The controls change what the legs run on, not the code: `before-shared-walk` runs them in a worktree of the commit before the shared walk; `no-required` and `linked-node-modules` change the fixture; `no-user-scope` sets an environment variable the fixture host reads |
| `goals/kits/install-in-any-order/` | **Left alone.** Its `directory` call is moved by FIX-3172 |
| FIX-3165's `resolveScopes` and `createAppCli` (FIX-3176, FIX-3181) | **Consumed** from `main`. The FIX-3165 epic owns `createAppCli`, built in its child FIX-3181; every app has FIX-3173's `add`, `pack` and `share` built in ([#6377](https://github.com/fixpoint-labs/flow-state-dev/pull/6377) at `1d1e6e3`), and FIX-3173 owns what they do ([Decided, not asked](DECISIONS.md#decided-not-asked)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `goals/plugins/a-folder-extends-an-app/` and its fixture host | The children's goal checks | Composed from their fixtures; it adds only the CLI path, the real resolver and the cross-child legs |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One goal check and fixture host, kept running after the wrap |
| **Leaves** | Teammates' own run on the layout, FIX-3169's |

**Net: flat.** A check is added; nothing in the framework changes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the epic's goal, proved on
one commit through the CLI. If wrong: an epic that wraps with each piece passing alone.

**[The debt](#whats-already-here-and-the-debt), flat:** one check and its fixture. If wrong: a
fixture host nobody keeps current.

No numbered decisions: the plan follows the closure rule and the epic's goal.

**Open: none.**

Improvement · `goals/` · medium · closure of [FIX-3166](../../epics/FIX-3166/SPEC.md)
