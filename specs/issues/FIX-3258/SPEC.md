# FIX-3258 · A conversation starts without a Git checkout; one place decides the coding default

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **installs the desktop app on a Mac with no developer tools** | `init` and `start` stop on git. No conversation | Chief of Staff answers. The screen says coding is off until git is installed ([D1](DECISIONS.md#d1)) |
| **starts Teammates in a folder no repository holds** | `start` refuses | Starts with coding off; the reason names `git init` ([D1](DECISIONS.md#d1)) |
| **wants a research and writing team in a repository** | Coder and *Code with* are always there | Sets *Coding* off. No Coder, no *Code with*, no agent checks; researcher still reads the files ([D2](DECISIONS.md#d2)) |
| **asks for a code change while coding is off** | n/a | Chief of Staff files nothing and says why coding is off and how to turn it on |
| **is signed in to Claude Code only, and chose no agent** | Refused: log in to Cursor | The first task asks once to pick Claude Code in *Code with*; the pick sticks ([D3](DECISIONS.md#d3)) |
| **chose Codex, which isn't signed in** | Refused with what to run | The same: a chosen agent is never swapped |

Teammates 0.x separates chat and knowledge work from the optional coding environment. Today the
server refuses to start without a git checkout, which only coding needs.

## The goal, and how we'll know it's met

**Someone with no git and no coding-agent sign-in installs Teammates, starts it, and talks to the
team; anyone can switch coding off and keep talking; and when coding is on, the agent a task runs
on is decided in one place that knows which agents are ready, and is never one nobody chose.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Someone who wants to chat, research or write should not need a repository or a coding-agent login"; done when "a conversation starts with no Git checkout and no coding-agent credentials" and "disabling coding leaves conversations working" ([FIX-3258](https://linear.app/fixpoint-labs/issue/FIX-3258)) |
| **Smaller, and rejected** | "`start` no longer throws without a checkout." Passes while Coder, *Code with* and coding tasks remain, each failing |
| **Bigger, and not this issue's** | Coding agents as plugins a person adds. A plugin-epic question; nothing here blocks it |
| **Not done if** | The check runs on a machine that has git · without git, a folder with a `.git` at or above it gets `.flow-state/` written · it reads `start`'s exit code but never gets an answer · coding off still runs an agent check, or a starter line, Chief of Staff's context or the composer still offers coding · a named, unready agent is swapped, or refused without what to run · Chief of Staff's context, the screen's default mark and the filed task name different agents · coding on and nothing chosen, a task is filed, an agent runs, or the screen or context marks an agent |

```mermaid
flowchart LR
  G["no git on PATH · a fresh folder · no agent sign-in"] --> S["teammates init, then start · real command"]
  S -->|"Chief of Staff answers · roster has no Coder · coding off names git"| P["PASS"]
  O["a repository · coding set off"] --> S
  S -->|"answers · no agent check ran · researcher reads a file"| P
  R["coding on · only Claude Code ready · nothing chosen"] -->|"asks, naming Claude Code · after the pick, task, context and screen agree"| P
  C["control · main"] -.->|"must FAIL · init exits naming git"| S
```

The check reads what a person would see: a teammate's answer, the roster, and the agent a task ran
on. Today's `main` fails the first path before any server listens.

| How we verify | |
|---|---|
| **Goal check** | New legs in `goals/teammates-lab/runs-from-its-folder/`, run as `pnpm tsx goals/teammates-lab/runs-from-its-folder/run.mts` · the install goal's scripted model and scripted agents · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | *No git*: `init` exits 0 with no `.git`; `start` answers; a message to Chief of Staff gets the scripted answer, and the stub counts that call; the roster has no `teammates.coder`; the app context names git as the reason. *Off*: in a repository with `coding: false`, the same answer, no agent's readiness check runs (each scripted agent counts its checks: 0), and `readProjectSource` returns a committed file. *Default*: with no `harness` set and only `claude-code` ready, a coding request files nothing, Chief of Staff's answer asks for a pick naming `claude-code`, and no agent run starts. After a *Code with* pick of `claude-code`, a filed task's frozen harness, Chief of Staff's context line and the readiness view's default mark all name `claude-code`, and the next request in that conversation files with no question. With `harness: codex`, or a *Code with* pick of Codex, and Codex not ready, nothing is filed and the refusal names `codex login` |
| **Input** | `PATH` with no `git`; for *default*, the goal's own config with scripted agents whose readiness it sets per agent (`GOAL_HARNESS=stub` makes all ready). Held out, each must pass too: a `git` on `PATH` that exits 1 the way the macOS stub does; for *default*, only `codex` ready, where the question must name `codex` and nothing runs before the pick; and no agent ready, where nothing is filed and the answer names what to run for each agent. *Refusal without git*: with the stub `git` and a `.git` above the folder, `init` and `start` exit non-zero, write nothing and name git |
| **Anti-game** | Read the teammate's answer through the client and the files on disk, never the coding-state resolver's return. The scripted model must be the one called |
| **Control that must fail** | Today's `main`: *no git* FAILs on `init`'s exit code. `GOAL_CONTROL=start-requires-git` (the old throw put back in `start` only) must FAIL on the answer. `GOAL_CONTROL=checks-when-off` must FAIL on 0 readiness checks. `GOAL_CONTROL=implicit-default` (the `?? "cursor"` put back, run with Cursor and Claude Code both ready, so the restored default is a ready agent) must FAIL on the *default* leg's files-nothing-before-the-pick and on the missing question |

## What changes

![Today: teammates start checks for a git checkout and stops without one, then loads three coding agents, a worktree host and Coder for every conversation. After: one coding state is resolved at start from git, the repository and the coding setting; conversations start either way; when it is on, the coding agents, worktrees and Coder are added, and the harness kit picks the agent from the pick and the setting, and asks when neither names one](figures/what-changes.svg)

Today the checkout gates the team. After, the team always starts, and one resolver opens or
closes the coding branch, with a reason when closed.

```diff
  // .flow-state/settings.json
  {
    "teammates": {
+     "coding": false,
      "harness": "claude-code"
    }
  }
```

```diff
  $ teammates init my-team --trust      # on a machine with no git
- git is not installed, and an app's folder lives in a git repository. Install git …
+ teammates folder: ~/my-team
+ Coding is off: git isn't installed. Install it (xcode-select --install) and restart.
```

**Docs:** update the Teammates install and settings pages with *Coding is optional* (what needs
git, the `coding` setting and `TEAMMATES_CODING`, that a coding agent is picked once); update the
`@flow-state-dev/teammates` README's settings table and the `@flow-state-dev/harness-manager`
README's `defaultHarness` entry. No new page. Written at release.

## How the default reaches a task

```mermaid
flowchart LR
  S["start · git, repository, coding setting"] -->|"on, or off with a reason"| K["kits installed"]
  K --> H["harness kit"]
  P["Code with pick"] --> H
  R["readiness rows"] --> H
  H -->|"pick, worker or setting · one agent"| T["the task"]
  H -.->|"nothing chosen · no filing"| Q["the question · names the ready agents"]
  H --> C["Chief of Staff's context"]
  H --> U["the screen's agent mark"]
```

Teammates decides at start whether coding is on. The harness kit decides which agent, and every
reader asks it. With nothing chosen it answers "nothing chosen", and the filing becomes a question.

## What stays as it is

- `init` still makes the folder a repository when git is installed (FIX-3169 D1, kept).
- The home-repository refusal and the other-owner refusal stay refusals.
- *Code with* picks, the `harness` setting, readiness checks and their remedies.
- GitHub routines and reviewers: they need a token, not a checkout.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Whatever already decides the coding default: the kit's `defaultHarness`, `taskHarness` (pick, worker `harness:`, default), the `?? "cursor"` in both `server/kit.ts` and `host.mts`, the app context's `harness` the screen marks as default | **Replaces** the two literals and the screen's copy with the harness kit's one resolution, which has no implicit agent. Searched `defaultHarness`, `harness ??`, `"cursor"` across `packages/teammates` and `packages/harness-manager`; this is the one way, made dynamic, not a second |
| [FIX-3193](https://linear.app/fixpoint-labs/issue/FIX-3193): the coding board's `runOf` and the prompt's `instructedPick` each re-spell the resolution order | **Absorbed**, for assignment: filing, refusal, the prompt and the screen's default call the one helper that says what a filing would take; "nothing chosen" is its answer too, so there is no fourth spelling. The board's display of a filed task keeps reading what the task froze |
| `harnessReadinessMixin`'s default and pick lines, `READINESS_GUIDANCE` | **Builds on.** They already tell Chief of Staff to refuse an unready agent and say what to run |
| The harness kit's `codingBoard` view, which every task card reads, coding or not | **Extends.** With no `workspace` the kit serves the board alone, so task cards survive coding off |
| `projectSourceTools` over the workspace host | **Leaves alone** with a checkout; with none, the tools answer that there is no working folder |
| [FIX-3169 D1](../FIX-3169/DECISIONS.md#d1): the folder you `init` becomes a repository | **Amended** by [D1](DECISIONS.md#d1): without git, `init` and `start` go on, coding off. With git, kept |
| [FIX-2876](https://linear.app/fixpoint-labs/issue/FIX-2876) and [FIX-2878](https://linear.app/fixpoint-labs/issue/FIX-2878): the pick, then the worker, then the kit default | **Amended.** The `harness` setting comes before the worker ([Decided, not asked](DECISIONS.md#decided-not-asked)), and [D3](DECISIONS.md#d3) removes the implicit last link: with no `harness` setting, the filing asks |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A coding state resolved at start (on, or off with reason and remedy) | `workingRepositoryTop`; `harnessReadiness` | Composed: the repository check, read as an answer instead of a throw. Readiness is per agent and changes at run time; this is per install and fixed at start |
| One upward `.git` walk in `@flow-state-dev/app/host` | fsdev's `trustRoot`; kitchen-sink's `checkoutTop` | Extends: fsdev's walk moves there and `trustRoot` calls it, so the no-git refusal adds no copy. Kitchen-sink doesn't depend on the app package; its copy stays |
| A `coding` setting and `TEAMMATES_CODING` | The `harness` setting | A `harness: "none"` would make one field mean both "which" and "whether" ([D2](DECISIONS.md#d2)) |
| The harness kit with no `workspace` | The kit as it is; an empty agents slot | Extends it: `workspace` becomes optional and its absence is the one off signal. An empty slot can't be, since a plugin can fill it |

| The debt | |
|---|---|
| **Removes** | The two `?? "cursor"` literals and the implicit agent they made; the screen's own default; the board's and the prompt's re-spelled order (FIX-3193); Teammates' `workingRepository` and `workingFolder` throws; three coding packages loaded when coding is off |
| **Adds** | A branch at start between coding on and off. Permanent by design: it is the feature |
| **Leaves** | The conversation's task board lives in the coding kit, so a no-coding install still installs that kit. [FIX-3282](https://linear.app/fixpoint-labs/issue/FIX-3282). Reading a plain folder's files with no repository: [FIX-3283](https://linear.app/fixpoint-labs/issue/FIX-3283) |

**Net: down.** Two default literals, three re-spellings of the order and two start-up throws go;
one start-up branch and one setting come in.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a teammate answers on a machine
with no git, coding switches off cleanly, and one resolver picks the agent. If wrong: we ship a
start that doesn't throw, and a team that still offers coding it can't do.

**[The debt](#whats-already-here-and-the-debt), net down:** two literals, three re-spellings of the
order and two throws go; one start-up branch and a setting come in. If wrong: the off branch rots untested.

1. **[D1](DECISIONS.md#d1) · No git, or no repository, means coding off, never a refused start.**
   If wrong: someone who wanted coding misses the one-line reason and thinks it's broken.
2. **[D2](DECISIONS.md#d2) · A `coding` setting turns it off on purpose.** If wrong: one more
   setting nobody uses.
3. **[D3](DECISIONS.md#d3) · No agent chosen means the first task asks once, naming the ready
   agents; a chosen one is never swapped.** If wrong: one extra pick for someone with one agent.

**Open: none.** D3 was amended after merge, by Jake's choice. Reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Feature · `teammates` + `harness-manager` + `app` · medium · no epic (project *Teammates and plugins*)
