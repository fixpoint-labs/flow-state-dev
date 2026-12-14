# FIX-3182 · Closure: an app boots from its `.flow-state/` folder, and nothing writes `.fsdev/`

**Spec** · [Decisions](DECISIONS.md)

## Five teams, and the run that proves each

| A team that… | After this epic | Proved by |
|---|---|---|
| **builds the next app on FSD** | Starts from `@flow-state-dev/app`; its settings are its kit's `config` | Leg a |
| **writes a plugin with a screen or settings** | Fills a UI slot, styled, and gets a settings page from `plugin.json` → `config` | Leg a, and FIX-3179's goal check |
| **runs an app in a repository** | One folder, `.flow-state/`: config committed, data and keys not | Legs a and b |
| **lets a coding run work in their repository** | Adds nothing to `.gitignore` | Leg c |
| **maintains fsdev** | One host, one restart parent, one `.env` loader, in the kit | The repository check, and FIX-3181's goal check |

This is the epic's QA pass: one `main` commit, after every other child merges, run the way a
user would. It is the only child that proves the whole.

## The goal, and how we'll know it's met

**An app built on FSD boots from a `.flow-state/` folder through the app kit alone: its settings,
keys, data, UI fills and plugin settings pages all come from that folder, nothing writes
`.fsdev/`, and Teammates keeps no host code of its own.** (The epic's goal, unchanged.)

| Is it the right goal? | |
|---|---|
| **The real need** | [FIX-3165's goal](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met): the next app doesn't rebuild the host; plugins get one way to add a screen or a setting |
| **Smaller, and rejected** | "Every child's goal check passed." Each passed alone, on its own commit; the gaps between them are what this run exists to find |
| **Bigger, and not this issue's** | Several users signing in to one kit app over a network (FIX-3198 is one operator; FIX-3151 D8). Plugins from folders and sharing (FIX-3166's closure, FIX-3175) |
| **Not done if** | The epic's list, each checked absent in item 4 · a check passed on a commit other than the pinned one · a leg passed with no run of its control · a finding is open |

```mermaid
flowchart LR
  A["one pinned main commit"] --> L1["leg a · a new app · init, start, fsdev dev"]
  A --> L2["leg b · Teammates on the folder"]
  A --> L3["leg c · Teammates asks in a bare repository"]
  A --> L4["leg d · four callers, one host, one app key"]
  L1 & L2 & L3 & L4 --> R["repository check · no .fsdev writer"]
  R --> P["PASS · the goal is met"]
  C["controls · one per leg"] -.->|"each must FAIL"| A
```

Every leg reads the page, HTTP answers, the disk and git, never a child's return value.

## How we verify

The QA plan, in the order [`orchestration.md`](../../../docs/contributing/orchestration.md#the-closure-issue-every-epic-ends-in-qa) sets.

**1 · The goal check**

| | |
|---|---|
| **Goal check** | `goals/app-kit/an-app-boots-from-its-folder/` (legs a, c, d and the repository check) and `goals/teammates-lab/runs-from-its-folder/` with two `git` commands (leg b) · model n/a · one pinned `main` commit, after every child below merges · report as a comment here, the closure PR's body when clean |
| **Leg a** · FIX-3176, 3178, 3180, 3181, 3189, **3203**, **3205** | A new app in its own package, on `createAppCli` alone, with a plugin kit that fills a UI slot and declares `config`. `a:init`: `init` writes `.flow-state/settings.json` and trusts only with `--trust`. `a:settings`, `a:data`: `start` answers its title from the folder's `settings.json` → the kit's name, and its store is in `.flow-state/data/<app>/`. `a:fill`: Chromium draws the fill, **and its stylesheet's rule applies** (computed style, FIX-3203). `a:page`: the plugin's settings page saves a value, and the app reads it after the restart (exit 75). `a:link`: a folder `settings.json` that is a link to the user's is refused, and the user's bytes never land in the folder (FIX-3205). `a:refused`: every `FOLDER_ENV_REFUSED` name set in a trusted folder's `.env`, and in a `.env.local` under `fsdev dev --app`, is absent from what the app reads. `a:git`: after all of it, `git status --porcelain --untracked-files=all` names nothing under `.flow-state/data/` and no `.env` (ER-2) |
| **Leg b** · FIX-3169, 3179 | Teammates' own goal passes on the pinned commit, and both commands print nothing: `git ls-files packages/teammates/{cli,server,src} \| grep -E '/(init\|doctor\|supervise\|open\|settings\|env-file)\.ts$'` and `git grep -nE 'parseEnv\|superviseServer\|"@flow-state-dev/fsdev"' -- packages/teammates/{cli,server,src}` |
| **Leg c** · FIX-3177 | The real `teammates` command on a fresh repository with one commit and no ignore file of any kind, a scripted harness that asks a stamped question, deletes `.flow-state/data/.gitignore` and runs `git add -A`. `c:read`: the task is held on the question, and the stamp is in the question the public client shows. `c:porcelain`: `git status --porcelain` in the checkout is empty |
| **Leg d** · FIX-3177 ER-9, 3181, **3212** (FIX-3204 to fold in), **3198** | One host on `createAppCli({ principals: "multi" })` serves four callers. The test app's own resolver names each caller from a fixture credential, never the request body; isolation and key selection run in the real host and kit code. The callers: alice and bob in different orgs, a second `alice` in another tenant and the same org, and a third `alice` in the first alice's tenant and another org. Each saves a user setting and writes a workspace file. `d:paths`: four different directories under `.flow-state/data/<app>/`. `d:isolated`: no caller reads another's setting or file, the org-only pair included. `d:app-key`: a generator **and an evaluator with a string model** each run for each principal, and every request carries the install's key (the folder's `.flow-state/.env`), also for alice, whose user-scope `.env` holds a different key, read where a local OpenAI-compatible endpoint records it; no evaluator refuses. A second app opened on the same install resolves the same key, and a key in `~/.flow-state/.env` is not read. Keys are per install ([Jake, 2026-12-13](DECISIONS.md#keys-per-install)). How the host knows which principal calls is FIX-3198's ([Decided, not asked](DECISIONS.md#decided-not-asked)) |
| **Repository check** · FIX-3177, **3209** | Run uncached: `packages/core/test/flow-state-spelling.test.ts` passes, and a folder with `.fsdev/`, `teammates.json` or `.teammates/` is refused by name with no `.flow-state/` written |
| **Anti-game** | The page, HTTP answers, the disk, git and the recorded request headers; never a helper's return. Fixtures import nothing from `@flow-state-dev/teammates` or `@flow-state-dev/fsdev` (checked). Processes get the goal's own home |
| **Controls that must fail** | a: `GOAL_CONTROL=fill-js-only`, the page loads a fill's module and not its stylesheet, must fail `a:fill`. b: both commands on `c0aa26a3cf`, the commit before FIX-3169 merged, print six files and matches in five. c: `GOAL_CONTROL=gitignore-guard`, no `info/exclude` line, must fail `c:porcelain`. d: `GOAL_CONTROL=user-id-only-paths`, data keyed on the user id alone, must fail `d:isolated` on the tenant-only pair; `GOAL_CONTROL=no-org-segment`, paths keyed on tenant and user only, must fail `d:isolated` on the org-only pair; `GOAL_CONTROL=user-file-layer`, patching the kit's loader so it reads `~/.flow-state/.env` again as a layer over the install's keys, must fail `d:app-key` (the model-free form is in `goals/app-kit/folder-keys-and-settings`, where it fails `a:key`, `c:key`, `d:principal-key` and `d:home-unread`). Repository: a `.fsdev` path planted in a file outside `core` must turn the spelling test red, then is removed |

The epic's own control, "today's `main`: every leg fails", no longer holds: leg b's commands
already print nothing on `main`. Each leg has its own control instead.

**2 · One journey per team the goal check does not walk.** None: the table above maps each team
to a leg. The plugin author's tab in Teammates is FIX-3179's goal, re-run in item 3.

**3 · Each child's own goal check**, re-run on the same commit, skipping legs item 1 walks:
`goals/app-kit/` `folder-keys-and-settings` (FIX-3176), `run-files-stay-out-of-git` (FIX-3177),
`a-ui-slot-fill-draws` (FIX-3178), `a-plugin-tab-in-teammates` (FIX-3179), `a-plugin-settings-page`
(FIX-3180), `a-new-app-starts-from-the-kit` (FIX-3181, FIX-3189), `a-failed-restart-rolls-back`
(FIX-3191), and FIX-3198's `the-host-signs-callers-in` once its spec merges. FIX-3203, 3205, 3209
and 3212 are fixes: their regression tests run in the package suites on the same commit.
Not graded twice, because item 1 walks them: `a-new-app-starts-from-the-kit` legs a to c (leg
a), `a-plugin-settings-page` `a:folder-file` and `a:read` (`a:page`), `folder-keys-and-settings`
`c:refused` (`a:refused`), `run-files-stay-out-of-git` legs a and d (leg c, the repository
check), and `runs-from-its-folder`, which is leg b.

**4 · The gap sweep**

- **Each seam** in [the epic's table](../../epics/FIX-3165/DECISIONS.md#coordination-seams),
  across both sides: scopes and plugin settings with FIX-3166, the `teammates` kit, goals and labs
  with FIX-3170, the Settings screen and restart, the admin flow (a save that sets a `trustedOnly`
  field answers `needsInit`), the one allow file, the plugin commands, the glossary.
- **Each rule** ER-1 to ER-11 at the place its *Checked at* names.
- **The docs** the set published, followed as written on leg a's app.
- **Every *not done if*** in the epic, checked absent.

## What changes

![Before the closure, each child proves its piece alone on its own commit, and five children are still open. The closure pins one main commit after all of them merge, runs legs a to d and the repository check, each with a control that must fail, re-runs every child's goal check, sweeps the seams, and files each finding as a child of the epic that blocks it](figures/what-changes.svg)

Left is what passes before the closure. Right is what only this run proves.

**Docs:** no documentation impact of its own. It follows the docs the set published, as written.

## What stays as it is

- Every child's goal check and its control: re-run, not rewritten.
- The run never chases another epic's merge. A check made stale is updated; a regression is filed.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The seven `goals/app-kit/` goals and `goals/teammates-lab/runs-from-its-folder/` | **Re-run** on one commit; leg b is the Teammates goal |
| `note-app` (`a-new-app-starts-from-the-kit/fixture/`) and the scripted harness of `runs-from-its-folder` | **Composed** into legs a and c |
| `goals/lib/module-patch` | **Reused** for the controls |
| [FIX-3175](../FIX-3175/SPEC.md), FIX-3166's closure | **Kept** as the shape this plan follows |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `goals/app-kit/an-app-boots-from-its-folder/` | The children's goal checks | Each proves one child on its own fixture; this one runs the cross-child path on one app and one host |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One goal check and its fixture, kept running after the wrap |
| **Leaves** | Several users signing in to one kit app over a network (FIX-3151 D8) |

**Net: flat.** A check is added; nothing in the framework changes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the epic's goal, proved on one
commit with a control per leg. If wrong: an epic that wraps with each piece passing alone.

**[The debt](#whats-already-here-and-the-debt), flat:** one check and its fixture. If wrong: a
fixture nobody keeps current.

No numbered decisions: the plan follows the closure rule and the epic's goal
([Decided, not asked](DECISIONS.md#decided-not-asked)).

**Open: none.**

Improvement · `goals/` · medium · closure of [FIX-3165](../../epics/FIX-3165/SPEC.md)
