# FIX-3174 · Optional `agents` and `claude` kits read `.agents/` and `.claude/` into our slots

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **keeps skills in `.agents/skills/`** | Copies each one into `.flow-state/workforce/org/skills/` | Installs the `agents` kit and runs `init` once. Every worker can use those skills |
| **keeps `AGENTS.md` at the repo root** | Workers never see it | Every worker can look it up as an org reference ([D3](DECISIONS.md#d3)) |
| **pulls a change that edits a skill** | n/a | The kit's files stop loading. The install report says they changed and names `init`, which shows the files and asks ([D1](DECISIONS.md#d1)) |
| **keeps subagents in `.claude/agents/`** | Not read | Still not read. The `claude` kit reads `.claude/skills/` only ([D2](DECISIONS.md#d2)) |
| **has a `.claude/skills` link to `.agents/skills`, as this repo does** | n/a | The `agents` kit reads the target. The `claude` kit refuses the link and names it, as every link is refused |
| **keeps an API key in `.claude/settings.local.json`** | n/a | No kit lists, reads or hashes that file. No key reaches a slot |

Both kits are opt-in. An app that installs neither reads nothing new.

## The goal, and how we'll know it's met

**A repo's `.agents/` skills and `AGENTS.md`, and its `.claude/` skills, reach every worker with no copy, and only as they were when the operator last confirmed them.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner, 2026-12-10: "Agents/claude plugins are separate kits to support them". The ship gate on this issue: bind the folder content, or put the risk to the owner again |
| **Smaller, and rejected** | "The kits read the folders once the repo is trusted." Trust once: a skill a pull changed loads unasked, which the gate refuses |
| **Bigger, and not this issue's** | `.claude/agents/` as workers ([D2](DECISIONS.md#d2)). `~/.claude/` and `~/.agents/` in the home folder. An org-wide instruction for every worker ([D3](DECISIONS.md#d3)). These folders on FIX-3227's Plugins screen |
| **Not done if** | A changed file loads before `init` · what fills is not what was hashed · a settings file is listed or read · a link is followed · an untrusted repo fills anything |

```mermaid
flowchart LR
  F["fixture repo · .agents · AGENTS.md · .claude · a key in settings.local.json"] --> R["fsdev run · no terminal"]
  R --> A["a worker holds the skill and the reference"]
  R --> B["edit one skill · it is gone · report names init"]
  R --> S["the key and the settings files are in no fill and no report line"]
  R --> L["linked .claude/skills · claude kit refused · target text in no claude fill"]
  A --> P["PASS"]
  B --> P
  S --> P
  L --> P
  C["control · gate ignores the hash"] -.-> X["must FAIL · b:changed"]
```

The check reads what the running app serves and what `fsdev run` prints, never the walk's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/kits/agents-folders/` · model n/a · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `a:fills` after `init --trust`, the served worker lists the `.agents` skill, the `.claude` skill and the `AGENTS.md` reference. `b:changed` one changed byte in a skill, then a start: none of that kit's fills, and stderr names the kit and `init`. `b:confirm` after `init --trust` again, they are back. `c:untrusted` an untrusted repo fills nothing from either kit. `d:secret` a fake key string in `.claude/settings.local.json` is in no served value and no report line. `e:link` with `.claude/skills` a link, the `claude` kit's install fails naming the link; the `agents` kit alone passes `a:fills` |
| **Input** | A fixture repo with both folders, a key file, and the link variant. A second skill set must pass too |
| **Anti-game** | Assert on the served worker, the exit code and stderr. Never on the walk's return or a mocked file system |
| **Control that must fail** | `GOAL_CONTROL=ignore-hash` must fail `b:changed`. `GOAL_CONTROL=list-whole-folder` must fail `d:secret`. Today's `main` fails `a:fills` |

## What changes

![Today the walk reads only the .flow-state folders, so .agents and .claude are copied by hand. After, a kit slot reads from the working root; the walk's gate passes those files only in a trusted folder and only while their hash equals the one init recorded; each reader gets one file from the bytes hashed; settings files are never listed](figures/what-changes.svg)

Left, the walk never reaches the repo's agent folders. Right, one more root kind, behind trust and the plugin enable's hash check.

**A kit author, and an app:**

```diff
  // a slot that reads beside .flow-state/, in the working root
  skills: slot.list(skillSchema, {
    files: ".agents/skills/*/**",
+   from: "working-root",                // trusted folder scope only; bound by hash
    read: readAgentsSkill,               // one file, as every reader
  }),

  // an app
- kits: [workforce({ model })],
+ kits: [workforce({ model }), agents()],     // from @flow-state-dev/workforce/kit
```

**Docs:** update `docs/architecture/kits.md` (the `from` option and its gate) in the implementation PR. At release, from the changeset: extend `apps/docs/docs/concepts/kits-and-slots.md` (files from the working root) and `apps/docs/docs/catalog/workforce/the-workforce-folder.md` (a section on the `agents` and `claude` kits). No new page.

## How a file reaches a worker

```mermaid
flowchart LR
  K["slot with from working-root"] --> G{"folder trusted · hash equals init's"}
  G -->|"no"| N["report · not trusted / changed, run init"]
  G -->|"yes"| W["read each file once · hash · keep bytes"]
  W --> R["the kit's reader · one file"]
  R --> C["contributes to workforce skills and references"]
```

The gate lists only under each pattern's fixed prefix (`.agents/skills/`, `AGENTS.md`, `.claude/skills/`), never the whole folder.

## What stays as it is

- Trust, granted once by `init`. The user scope reads nothing beside `~/.flow-state/`.
- The walk for `.flow-state/` roots and plugins, and the plugin enable.
- Coding harnesses, which read `AGENTS.md` and `.claude/` in their own checkout.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The shared walk, `fillFromFiles` (`kit-folder`) | **Extends:** a slot may read from the working root. Patterns there match only that slot's kit. The one walk; no second listing |
| The plugin enable's gate: `readTree`, the hash check, fill from the hashed bytes (FIX-3173, FIX-3227's enable-by-hash) | **Builds on:** the same check, over the files the kit's patterns match |
| `trust.json` (`app-folder-trust`): grant, `trustedOnlyHash`, plugin enables | **Extends:** each kit's files hash, beside `plugins`, under the same lock. No second file |
| `init`'s `confirmTrust`, which asks again for each kit not confirmed | **Extends:** it also shows a kit's files and hash when they changed |
| Workforce's readers (`loader/read-skill.ts`, `read-document.ts`) | **Builds on:** same entries. The Linear note's `read-worker-skills.ts` is gone, and `readSkillsDirectory` already lists no folder |
| [FIX-3166 decided-3174](../../epics/FIX-3166/DECISIONS.md#decided-3174) | **Kept:** separate kits. **Amended:** not "extra folder-scope roots", since the walk refuses two scopes of one kind |
| [FIX-3166 A1](../../epics/FIX-3166/DECISIONS.md#decided-trust) trust-once | **Amended for these files only:** bound by content ([D1](DECISIONS.md#d1)) |

Searched `fillFromFiles`, `listFiles`, `readdir`, `treeHash`, `enablePlugin`, `grantTrust` in `packages/`: a new root kind on the one walk and a new subject of the one enable, not a new way to read or bind files.

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `from: "working-root"` on `slot.*` | Hand-built extra scopes | Two `folder` scopes are refused. A slot option keeps it per kit and in the gate |
| A files hash per kit in `trust.json` | `plugins.<name>` | A plugin named `agents` must not satisfy it. Same shape and lock |
| The `agents` and `claude` kits, in `@flow-state-dev/workforce/kit` | A new package each | They only fill workforce slots |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | The option, the record field and two small kits. Permanent by design |
| **Leaves** | `.claude/agents/` unread ([D2](DECISIONS.md#d2)) |

**Net: up, small.** No second walk, hash or trust path.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** the folders reach workers, bound to what the operator confirmed. If wrong: the gate's trust-once risk ships, or the copy stays.

**[The debt](#whats-already-here-and-the-debt), up, small:** one slot option, one record field, two kits. If wrong: a second binding path grows beside the plugin enable.

1. **[D1](DECISIONS.md#d1) · Bind by hash: a changed file stops loading until `init`.** If wrong: workers lose skills after most pulls.
2. **[D2](DECISIONS.md#d2) · `claude` reads `.claude/skills/` only.** If wrong: Claude Code users wait for subagents.
3. **[D3](DECISIONS.md#d3) · `AGENTS.md` is an org reference, not always-on.** If wrong: workers skip it.

**Open: none.** D1 is the one to weigh. **Depends on** [#6476](https://github.com/fixpoint-labs/flow-state-dev/pull/6476) (open): it rewrites the allow file's writer and put-back.

Feature · `core` + `engine` + `app` + `workforce` · medium · no epic (left [FIX-3166](../../epics/FIX-3166/SPEC.md))
