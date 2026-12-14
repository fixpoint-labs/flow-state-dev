# FIX-3174 · Optional `agents-skills` and `claude-skills` plugins read `.agents/` and `.claude/` skills into our slots

**Spec** · [Decisions](DECISIONS.md)

**Drafted as plugins, pending the owner's pick** ([D0](DECISIONS.md#d0)): the project spec's PD-1 says these are plugins; the
first draft shipped them as kits. Recommended: plugins.

## What's supported

| | What | Why, and where it goes later |
|---|---|---|
| **Read** | Skills in `.agents/skills/` (`agents-skills`) and `.claude/skills/` (`claude-skills`) | The same `SKILL.md` folders workforce reads |
| **Read** | `AGENTS.md` at the repo root, as one org reference (`agents-skills`) | Workers look it up ([D3](DECISIONS.md#d3)) |
| **Not read** | Subagents (`.claude/agents/`) | They name Claude Code's tools; a later issue adds a tool mapping ([D2](DECISIONS.md#d2)) |
| **Not read** | Hooks | They run shell commands; a hook mapping is a plugin `hooks/` design of its own |
| **Not read** | Settings (`settings.json`, `settings.local.json`) | They hold keys and permissions (FIX-3229) |
| **Not read** | MCP config (`.mcp.json`) | It starts servers; tools come through capabilities |
| **Not read** | Commands (`.claude/commands/`) | No workforce slot for them; a later issue if someone asks |
| **Not read** | Claude Code plugins (`.claude-plugin/`) | A different layout; FSD's own plugins are the way in |

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **keeps skills in `.agents/skills/`** | Copies each into `.flow-state/workforce/org/skills/` | Adds the `agents-skills` plugin to the folder (terminal or Plugins screen), sees the files, enables. Every worker can use them |
| **keeps `AGENTS.md` at the repo root** | Workers never see it | Every worker can look it up as an org reference |
| **pulls a change that edits a skill** | n/a | That plugin stops loading. The report and the Plugins list say its files changed; turning it on again shows them and asks |
| **keeps subagents in `.claude/agents/`** | Not read | Still not read |
| **has a `.claude/skills` link to `.agents/skills`, as this repo does** | n/a | `agents-skills` reads `.agents/skills/` by its real path. `claude-skills` refuses the link and names it. No link is followed |
| **keeps an API key in `.claude/settings.local.json`** | n/a | No plugin's `workingRoot` may name it: the gate's allow-list refuses the plugin, so it is never listed, read or hashed ([decided](DECISIONS.md#allow-list)) |

An app whose folder enables neither plugin reads nothing new.

## The goal, and how we'll know it's met

**A repo's `.agents/` skills and `AGENTS.md`, and its `.claude/` skills, reach every worker with no copy, and only as they were when the operator last enabled them.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner, 2026-12-10: "Agents/claude plugins are separate kits to support them". The ship gate on this issue: bind the folder content, or put the risk to the owner again |
| **Smaller, and rejected** | "Read the folders once the repo is trusted." A skill a pull changed would load unasked, which the gate refuses |
| **Bigger, and not this issue's** | `.claude/agents/` as workers ([D2](DECISIONS.md#d2)). `~/.claude/` and `~/.agents/`. An org-wide instruction ([D3](DECISIONS.md#d3)). A one-click list of bundled plugins on the Plugins screen |
| **Not done if** | A changed file loads before it is enabled again · what fills is not what was hashed · a settings file is listed or read, by any plugin's manifest · a link is followed · an untrusted repo fills anything · a worker from another root misses the skill |

```mermaid
flowchart LR
  F["fixture repo · .agents · AGENTS.md · .claude · a key in settings.local.json · workers in three roots"] --> R["fsdev run · no terminal"]
  R --> A["every worker holds the skill · the reference is served"]
  R --> B["edit one skill · plugin off · report says changed · no terminal re-enables it"]
  R --> S["the key and the settings files are in no fill and no report line"]
  R --> L["linked .claude/skills · claude-skills refused · target text in no claude-skills fill"]
  A --> P["PASS"]
  B --> P
  S --> P
  L --> P
  C["control · gate hashes the plugin folder only"] -.-> X["must FAIL · b:changed"]
```

The check reads what the running app serves and what `fsdev run` prints, never the walk's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/plugins/agents-skills/` · model n/a · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `a:fills` after `add` with a yes on a terminal, a worker in the folder's `workforce/`, one in the user scope and one from another plugin each list the `.agents` skill and the `.claude` skill; the `AGENTS` reference is served. `b:changed` one changed byte in a skill, then a start: no fill from that plugin, stderr names it as changed; `add` with no terminal adds nothing and `init --trust` changes nothing. `b:confirm` after `add` with a yes again, they are back. `c:untrusted` an untrusted repo fills nothing from either. `d:secret` a fake key in `.claude/settings.local.json` is in no served value and no report line. `e:link` with `.claude/skills` a link, `claude-skills` fails naming the link; `agents-skills` alone passes `a:fills`. `f:dup` one skill name in both real folders, or in `.agents/skills/` and the org folder, fails the start naming both. `g:named-secret` a third-party plugin whose `workingRoot` names `.claude/settings.local.json` is refused by `add` and by the gate, naming the path; the key is in no served value |
| **Input** | A fixture repo with both folders, a key file, workers in three roots, the link variant. A second skill set must pass too |
| **Anti-game** | Assert on the served workers, the exit code and stderr. Never on the walk's return or a mocked file system |
| **Control that must fail** | `GOAL_CONTROL=plugin-folder-hash` must fail `b:changed`. `GOAL_CONTROL=same-root-skills` must fail `a:fills`. `GOAL_CONTROL=no-allow-list` must fail `g:named-secret`. Today's `main` fails `a:fills` |

## What changes

![Today the walk reads only the .flow-state folders, so .agents and .claude are copied by hand. After, a plugin's plugin.json names working-root paths; the walk's gate reads them with the plugin's own files, under one enable hash; a changed file turns the plugin off until it is enabled again; settings files are never named](figures/what-changes.svg)

Left, the walk never reaches the repo's agent folders. Right, an enabled plugin's root takes in the working-root paths its `plugin.json` names, under its one enable hash.

```diff
  // packages/workforce/plugins/agents-skills/plugin.json  (packed at release)
  {
    "name": "agents-skills",
+   "workingRoot": {                                   // plugin path ← path from the working root
+     "workforce/org/skills/": ".agents/skills/",
+     "workforce/org/references/AGENTS.md": "AGENTS.md"
+   }
  }
```

**Docs:** update `docs/architecture/kits.md` (the `workingRoot` field and its gate) in the implementation PR. At release, from the changeset: the *Plugins* page (the field) and `apps/docs/docs/catalog/workforce/the-workforce-folder.md` (a section on the two plugins). No new page.

## How a file reaches a worker

```mermaid
flowchart LR
  P["plugin in the folder scope · plugin.json names working-root paths"] --> G{"folder trusted · one hash of its files and those paths equals the enable"}
  G -->|"no"| N["report · not trusted / files changed"]
  G -->|"yes"| W["each file read once · hashed · bytes kept"]
  W --> R["workforce's own reader · one file"]
  R --> C["skills reach every worker · AGENTS reference"]
```

Only the named prefixes are listed (`.agents/skills/`, `AGENTS.md`, `.claude/skills/`), never the whole folder.

## What stays as it is

- Trust, granted once by `init`. `init --trust` never enables a plugin.
- The plugin enable record, `add`'s show-and-ask, and the Plugins list's reasons.
- Coding harnesses, which read `AGENTS.md` and `.claude/` in their own checkout.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The gate in `fillFromFiles` (`engine/folder/fill.ts`): `readTree`, the enable hash, fill from the hashed bytes into `root.contents` | **Extends:** a plugin's root takes in its `workingRoot` paths, read once into the same `contents` under the same cap |
| `plugins.<name>.hash` in `trust.json`, written only by `enablePlugin` | **Unchanged shape:** the hash covers the named files too. No new field, no new subject |
| `add`'s show-and-ask, and no-terminal refusal (`plugin-commands.ts`) | **Extends:** shows the working-root files beside the plugin's own |
| The put-back's `treeOutcome` (#6476, merged) | **Extends:** hashes the same way, so a failed restart keeps these enables |
| The Settings plugin list (FIX-3214) and FIX-3227's Plugins screen | **Free:** listed with the gate's reason; FIX-3227's Turn on re-shows and enables |
| `assembleRoster` joins a worker's skills by its own root | **Extends:** a plugin that hires no worker lends its org skills to every worker ([decided](DECISIONS.md#library-skills)) |
| Workforce's readers (`read-skill.ts`, `read-document.ts`) | **Builds on:** no new reader |
| [FIX-3166 decided-3174](../../epics/FIX-3166/DECISIONS.md#decided-3174) | **Amended, pending D0:** plugins, not kits |

Searched `fillFromFiles`, `readTree`, `hashFiles`, `enablePlugin`, `treeOutcome`, `assembleRoster` in `packages/`: one more field on the one manifest, read by the one gate.

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `workingRoot` in `plugin.json` | A `kit/` declaring a slot | No kit can add a root to the walk ([D0](DECISIONS.md#d0)) |
| The two plugins, in `packages/workforce/plugins/` | Kits in `@flow-state-dev/workforce/kit` | PD-1: they declare no points |
| Library skills in `assembleRoster` | Copying skills per root | Today a skills-only plugin reaches nobody |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One manifest field and its allow-list, a hash part, one roster rule, two packs. Permanent by design |
| **Leaves** | `.claude/agents/` unread. No one-click bundled-plugin list on the Plugins screen |

**Net: up, small.** No second walk, hash, record or enable path.

## Sign off

**[D0](DECISIONS.md#d0) · Plugins or kits.** Asked of the owner on #6489; this draft is (a) plugins. If wrong: desktop users never get these folders, or the project spec says the opposite.

**[The goal](#the-goal-and-how-well-know-its-met):** the folders reach every worker, bound to what the operator enabled. If wrong: trust-once risk ships, or the copy stays.

1. **[D1](DECISIONS.md#d1) · A changed file turns the plugin off until enabled again.** If wrong: workers lose skills after most pulls.
2. **[D2](DECISIONS.md#d2) · `claude-skills` reads `.claude/skills/` only.** If wrong: Claude Code users wait for subagents.
3. **[D3](DECISIONS.md#d3) · `AGENTS.md` is an org reference.** If wrong: workers skip it.

**Open: D0.** **Depends on** FIX-3227's Turn on for re-enabling without a terminal; until it lands, re-enabling is `add` on a terminal.

Feature · `engine` + `app` + `workforce` · medium · no epic (left [FIX-3166](../../epics/FIX-3166/SPEC.md))
