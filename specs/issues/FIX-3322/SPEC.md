# FIX-3322 · Teammates' Claude Code coder runs like the CLI: effort, passed keys, and which skills it loaded and used

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **hands a hard coding task to Claude Code in Teammates** | It thinks at medium effort. Nothing says so | It thinks at high, and its first line says `effort high` once the run reports it (`effort high (asked)` until its first tool) |
| **runs a task whose model names an effort** (`{ id, params: { effort: "max" } }`) | The effort is dropped: medium | That effort. The model list offers each model's levels, so the model check accepts it |
| **asks for work that uses a repository skill that calls Linear** | The skill's Linear step fails: `LINEAR_API_KEY` never reaches the run | The operator names it once (`teammates.pass`, or `TEAMMATES_PASS`) and the run can read it. A key nobody named stays out |
| **wants to know if the repository's `CLAUDE.md` and skills applied** | Nothing in the feed says what the run loaded | The run's first line names the `CLAUDE.md` files it loaded, its skill count (names when opened), the model and the effort, as the run reported them |
| **watches a run use a skill** | The step reads `Used Skill` | The step reads `Used skill issue-spec` |
| **keeps personal Claude Code settings in `~/.claude`** | They don't load in Teammates runs | They still don't ([D3](DECISIONS.md#d3)) |

The POC (`poc/what-the-run-loads/`) found three causes, and a user can see none of them.

## The goal, and how we'll know it's met

**A person who hands a coding task to Claude Code in Teammates gets a run that thinks as hard as
Claude Code does in the terminal, can use the keys the operator named, and shows in its feed
which instructions and skills it loaded and which skills it used.**

| Is it the right goal? | |
|---|---|
| **The real need** | *"I want it to work the way it would if I gave the task to Claude Code directly, and I want to see which skills activate."* (Jake, FIX-3322) |
| **Smaller, and rejected** | "Pass `effort: high`." Easy, and the run still fails on Linear, and still nobody can tell if the repository's skills applied |
| **Bigger, and not this issue's** | Exactly the CLI, personal settings included (kept out, [D3](DECISIONS.md#d3)) · web search and fetch (FIX-3323, an owner call) · a person picking the effort on the page (FIX-3324) |
| **Not done if** | The unit suite is green and no real Claude Code turn ran · the first line is built from the options Teammates passed, not from what the run reported · the line says `high` but the run thinks at medium · the key is readable because the whole server environment was passed |

```mermaid
flowchart LR
  I["scratch repo · fresh code word, skill, two keys"] --> R["a real Claude Code task in Teammates"]
  R --> F["the task's feed and the run's own answers"]
  F -->|"effort high · CLAUDE.md and skill named · used skill named · named key only"| P["PASS · goal met"]
  C["controls · no effort · no project settings · empty pass"] -.-> R
  F -.->|"under each control"| X["must FAIL · the leg it breaks, by name"]
```

The check grades the feed against what the run itself did: what it answered with no tool, and
what it printed. It never grades the options Teammates built.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/the-claude-coder-runs-like-the-cli/`, on `lab.mts` · real Claude Code · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `effort`: the run prints `CLAUDE_EFFORT` as `high`, and the first line says `effort high`, not `(asked)`. `instructions`: the first answer has the code word with no tool used, and the first line names the scratch `CLAUDE.md`. `skills`: the first line, opened, lists `zebra-check`, and the step reads `Used skill zebra-check`. `keys`: the named key prints its value; an unnamed key set on the server prints nothing |
| **Input** | A git repo written fresh each run: `CLAUDE.md` with a new code word, one project skill, two keys with new values. Another code word or skill name must pass too |
| **Anti-game** | Read the line from the task popup's feed through the public client, not from the agent. Never assert on `settingSources`, `effort` options or the env Teammates built |
| **Control that must fail** | `GOAL_CONTROL=no-effort` (Teammates passes no effort) must FAIL `effort`. `GOAL_CONTROL=no-project-settings` (the run loads no project settings) must FAIL `instructions` and `skills` on the line. `GOAL_CONTROL=empty-pass` must FAIL `keys` |

## What changes

![Three gaps between Teammates' settings and the Claude Code run: effort now goes from the model or the harness default into the run; named keys now go from the setting into every coder's environment; what the run loaded now comes back out as one line in the task's feed, and a Skill step names its skill](figures/what-changes.svg)

Two paths go in (effort, named keys) and one comes out (what the run loaded and used). Today
each stops at the harness edge.

**What an operator writes:**

```diff
  // .flow-state/settings.json
  {
    "teammates": {
      "harness": "claude-code",
+     "pass": ["LINEAR_API_KEY"]
    }
  }
+ // or, in the launch environment: TEAMMATES_PASS=LINEAR_API_KEY
```

**What a host writes against the package:**

```diff
  claudeCodeHarness({
    extraAllowedTools: ["Grep", "Glob", "Skill"],
+   effort: "high", // the run's effort when its model names none
  })
+ // A model selection's effort wins: { id: "<model>", params: { effort: "max" } }
```

**Docs:** update the Claude Code harness page (`apps/docs/docs/catalog/harnesses/claude-code.md`:
*As a harness*, the `effort` option and a model's effort; *What it emits while it works*, the
first line and skill steps), update the Teammates starter page
(`apps/docs/docs/catalog/starters/teammates.md`, a section beside *Give the agents a GitHub
account*: passing keys to coding runs), and the `claude-code` README's options. No new page.

## How it reaches the run, and back

```mermaid
flowchart LR
  S["Teammates settings · pass"] --> H["coding harnesses"]
  M["task model · params.effort"] --> A["Claude Code block"]
  H -->|"effort high · named keys"| A
  A -->|"effort · callback hook"| Q["Claude Code run"]
  Q -->|"init · CLAUDE.md loaded · effort applied"| A
  A -->|"one keyed line"| T["task feed"]
  Q -->|"Skill call"| T
```

What the run loaded comes back through the SDK's own messages and one callback hook in the
SDK query options' `hooks`, beside the access mapping's `PreToolUse` callback (`withPreToolUse`
in `sdk/access.ts`). It is not the block's own `hooks` (`HookFillsConfig`), and never a
settings-file hook.

## What stays as it is

- Personal `~/.claude` settings stay out of Teammates runs ([D3](DECISIONS.md#d3)).
- The repository's settings-file hooks stay off (FIX-2421 D1).
- The tools a run may use. Web search and fetch stay off (FIX-3323).
- Kitchen Sink's `KITCHEN_SINK_HARNESS_PASS` and its session header behave as today; only its
  parsing moves to the shared parser. Other hosts of
  `claudeCodeHarness` keep Claude Code's own effort unless they set one.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `coding-harness` · `claudeCodeHarness`, `claudeCodeAgent` | **Extends.** An `effort` option on both |
| A model's settings as `params` (FIX-2878; Cursor's `cursorSelection`) | **Builds on.** Claude Code reads `params.effort` the way Cursor reads its params: the fed model wins, the option is the default |
| harness-manager's model check (`listsModel`) | **Builds on.** Claude Code's model list reports each model's effort levels as `variants`, the shape the check reads. The levels come from the SDK: each `supportedModels()` row's `supportedEffortLevels` (`ModelInfo` in `sdk.d.ts`, SDK ≥ 0.3.316), one variant `{ params: { effort } }` per level. No static list. A row with no levels (or `supportsEffort: false`) gets no variants, so a selection that names an effort for it fails the check and runs the default model with the refusal recorded, as an unlisted Cursor variant does today |
| Passing named keys to a run: `harnessEnv({ pass })`, which Kitchen Sink extends with `KITCHEN_SINK_HARNESS_PASS` (FIX-2421), and each harness factory's `extraEnv` | **Builds on.** Teammates resolves its `pass` names with `harnessEnv({ pass })` and hands them to each factory's `extraEnv`, as it already does for the GitHub account. The second host setting that names keys; one allowlist under both |
| Reading a list of key names: Kitchen Sink's `readHarnessTrust` (`apps/kitchen-sink/lib/harness-workspace.ts:84-95`: split, trim, drop blanks, variable-name check, dedupe) | **Lifted.** One `parseHarnessPass` in `@flow-state-dev/core/harness`, beside `harnessEnv`, returns the names and the ones that are not variable names. Kitchen Sink and Teammates' settings schema both call it; each refuses by its own setting's name |
| Saying what a run loaded: Kitchen Sink's session header (FIX-2421) | **Leaves alone.** It states what the host asked for; this line states what the run reported. Searched `init`, `InstructionsLoaded`, `loaded`, `skills` across `packages/` and `apps/`: nothing else. `translate.ts` drops the `init` message today |
| Naming a tool step: ui's `toolSubject`, `TOOL_VERB_MAP` | **Extends.** `toolSubject` reads the call's `skill` for the step's name (`Used skill <name>`); one `TOOL_VERB_MAP` row gives a group's `used N skills` |
| FIX-2421 [D1](../FIX-2421/DECISIONS.md#d1) (project settings in, settings-file hooks off) and [D2](../FIX-2421/DECISIONS.md#d2) (personal settings out) | **Kept**, both. D2 by [D3](DECISIONS.md#d3) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `effort` on `claudeCodeAgent` and `claudeCodeHarness` | `coding-harness` · Cursor's model `params` | Composed: Cursor's order; the option is the default for a model that names none |
| Effort `variants` in Claude Code's model list | `listsModel` · Cursor's `variants` · the SDK's `supportedEffortLevels` | Composed: the same shape, read from the SDK; the check is unchanged |
| Teammates `pass`, `TEAMMATES_PASS` | `harnessEnv` · `extraEnv` · Kitchen Sink's setting | Composed: names through `parseHarnessPass` and `harnessEnv` into `extraEnv` |
| `parseHarnessPass` in `core/harness` | Kitchen Sink's `readHarnessTrust` · `harnessEnv` | Lifted from Kitchen Sink, so two hosts share one parser |
| One `data` item type in `@flow-state-dev/claude-code`: what the run loaded | `status` · Kitchen Sink's header · a `message` · a neutral type in `core/harness` | A status is transient and hidden in Teammates; a header states config; a message enters history. Not `core/harness`: only Claude Code produces it. It moves there when a second harness reports what loaded |
| An `InstructionsLoaded` callback | Settings-file hooks · the block's `hooks` (`HookFillsConfig`) · the SDK query options' `hooks` | Merged into the SDK query options' `hooks` beside `withPreToolUse` |
| A Skill step's name, and a `skill` row for groups | `toolSubject` · `TOOL_VERB_MAP` | Extends them |

| The debt | |
|---|---|
| **Removes** | Kitchen Sink's own copy of the key-name parsing in `readHarnessTrust`, replaced by `parseHarnessPass` |
| **Adds** | A second host setting naming keys, beside Kitchen Sink's: permanent by design, each host owns its settings over one parser and one mechanism. A Claude Code item type and a Teammates renderer for it: permanent by design, scoped to the one producer until a second harness reports what loaded |
| **Leaves** | Codex and Cursor runs show no first line (their vendors' load reports are not checked here). Teammates' Codex runs `contained` and reaches GitHub only, so a named key for another service reaches Codex but the service does not: an owner call on network reach, beside FIX-3323. Each adapter keeps its own emit helper (`coding-harness` row). Web tools (FIX-3323) and an effort pick on the page (FIX-3324) |

**Net: up, a little.** Three options, one shared parser and one Claude Code item type are added;
one copy of the parser is removed. Each composes on a piece that exists.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** effort, keys and what loaded,
graded on a real run. If wrong: we ship a stronger coder nobody can check, or hold this for a
page-level effort picker it was never meant to carry.

**[The debt](#whats-already-here-and-the-debt), net up a little:** three options, one shared
parser and one Claude Code item type; Kitchen Sink's parser copy removed. If wrong: a second
harness that reports what loaded has to move the item type into `core/harness`.

1. **[D1](DECISIONS.md#d1) · Teammates' Claude Code coder thinks at high effort unless its model
   names another.** If wrong: every coding task costs more and runs longer than it needs to.
2. **[D2](DECISIONS.md#d2) · The operator names the keys a coding run gets; a named key reaches
   all three coders.** If wrong: a key named for Claude Code's skills also reaches Codex and
   Cursor runs.
3. **[D3](DECISIONS.md#d3) · Personal `~/.claude` settings stay out of Teammates runs.** If
   wrong: "like the CLI" still lacks the owner's own skills and agents.

**Open: none.** D3 is the one to weigh: it narrows "like the CLI" to "like the CLI in this
repository". The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

Improvement · `claude-code` + `core` + `ui` + `teammates` + Kitchen Sink · medium · no epic
