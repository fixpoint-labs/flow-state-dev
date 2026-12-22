# FIX-3351 · One coder per coding agent: a teammate hands work to the coders on its list, and *Code with* goes

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **tells Chief of Staff "have Codex do this"** | Is told to pick Codex in *Code with*; nothing starts | Codex does it |
| **asks for a code change and names no agent** | It runs on the *Code with* pick or the install's `harness` setting; with neither, they are asked | It goes to that teammate's **Preferred coder**. With none set, to the only coder that is ready; with several ready, they are asked ([D3](DECISIONS.md#d3)) |
| **doesn't want a teammate using Cursor** | Has no way to say so | Unticks the Cursor coder on that teammate. The server refuses it in every conversation, open ones too. A coder they hired themselves on Cursor is its own tick box ([D1](DECISIONS.md#d1)) |
| **wants a harder follow-up on a bigger model** | The follow-up keeps the first task's model | The follow-up names a model or effort. The coder and its session stay the same ([D2](DECISIONS.md#d2)) |
| **opens Researcher, which hands out no coding work** | Its header counts the coding agents this machine can run | Its header says nothing about coding. Opened, it lists the agents signed in here and says Researcher can't hand work to them |
| **opens Chief of Staff** | The same machine-wide count | The header counts *its* coders that are ready; opened, it lists them and marks the preferred one |

## The goal, and how we'll know it's met

**The coder you name does the work; if you name none, the teammate's preferred coder does; a
teammate can't hand a task to a coder taken off its list; and its header shows which ones it can use.**

| Is it the right goal? | |
|---|---|
| **The real need** | "The task should simply be assigned to a worker, of which there are multiple coder options", with a preference used only "if nothing else indicates a specific one", and "if we don't want the worker to have access to a harness, we can remove it" (Jake, 2026-12-22) |
| **Smaller, and rejected** | Rename the menu to "Prefer coding with". The label improves, but a coder named in words still does nothing and the server still overrules the assignment |
| **Bigger, and not this issue's** | Narrowing the coders for one conversation from the header. A follow-up: a conversation already has its own delegate list to edit |
| **Not done if** | The list is a prompt rule that a direct filing gets past · an open conversation ignores a coder taken off · several coders are ready, none is preferred, and one is picked silently · a named coder that isn't ready is swapped · a follow-up stores the new model but runs on the old one, or loses its session |

```mermaid
flowchart LR
  T["Chief of Staff · real model · preferred is Claude Code"] -->|"have Codex do it"| N["Codex ran"]
  T -->|"no coder named"| P["Claude Code ran"]
  T -->|"Cursor, taken off"| R["refused · Cursor never ran"]
  N --> OK["PASS"]
  P --> OK
  R --> OK
  M["control · today's main"] -.->|"must FAIL · Codex never ran"| N
```

The check reads which agent ran, never what the teammate said. On today's `main` the first path fails.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/coding-goes-to-the-coder-you-asked-for/`, replacing `code-with-reaches-the-task` · `openai/gpt-6-luna` for the teammate, scripted coders · a real browser sets the preference and takes a coder off · run by the implementer at completion, `main` through its before-state checkout · verdict in the implementation PR |
| **Input** | All three coders ready unless the leg says otherwise; Claude Code preferred. *Named*: "Have Codex fix the typo in the README's first line." *Preferred*: the same with no coder named. A second wording of each, and swapping the agents' parts, must pass too |
| **Signal** | Read from the stored task, the run record and the scripted coder's report, 3 runs of 3 for each wording. *Named*: all say Codex. Asked next for Claude Code, a second task runs there and the first stays on Codex. *Preferred*: all say Claude Code. *Unclear*: no preference; the turn ends asking which coder, with nothing filed. *Only one ready*: that one runs, unasked. *Taken off*: Cursor runs once, is taken off, and a request for it in that same conversation starts no Cursor run |
| **Anti-game** | Never grade the reply's wording or the `assignee` alone. No worker file or prompt names an agent |
| **Control that must fail** | Today's `main` and `always-preferred` on *Named*. `no-preference` (the teammate isn't told) on *Preferred*. `pick-first` on *Unclear* |
| **Package tests, on every push** | What code decides, not a model, each seen to fail first: a filing sent straight to the board for a coder taken off is refused (check off); a follow-up's new model and effort run in the same session, and the next one keeps them (old model kept); the header's count and preferred mark follow the list, not the machine (readiness alone) |

## What changes

![Today: Code with, the install's harness setting, a worker's harness line, a lock and settings carried from earlier tasks all feed a server step that picks an agent for one Coder. After: Chief of Staff hands a task to one of three coders on its delegate list, each tied to one agent, and the server only checks the list](figures/what-changes.svg)

Today the server picks the agent after the task is handed out. After, handing it out is the pick.

```diff
  # workers/claude-code/WORKER.md      (and codex, cursor; workers/coder/ goes)
+ name: Claude Code
+ flow: coder
+ harness: claude-code
```

```diff
  createTask({
    goal: "Fix the flaky login test",
-   assignee: "teammates.coder",         // the server picks the agent
+   assignee: "teammates.codex",
+   input: { model: "gpt-6-sol" },       // optional; else the coder's default
  })
```

```diff
  Edit teammate — Chief of Staff
+   Can hand coding to   [x] Claude Code  [x] Codex  [ ] Cursor
+   Preferred coder      [Claude Code ▾]

  Composer
-   [Attach] [Mention] [Code with • Cursor ▾]
+   [Attach] [Mention]
```

**Docs:** update the harnesses catalog page, *Coding harnesses*, the kits, workforce and `WORKER.md`
references, *Harness runs*, the workforce catalog page, and the Teammates starter page: *Code with*, run settings and locks go; one coder per
agent, a task's `model`, and *Preferred coder* come in. Update the `harness-manager` and `teammates`
READMEs. No new page. Written at release.

## How a task reaches a coder

```mermaid
flowchart LR
  U["the person's request"] --> A["the teammate decides<br/>named · preferred · only one ready · ask"]
  S["its Preferred coder"] -->|"told, not enforced"| A
  A -->|"assignee, model"| B["the board"]
  L["its delegate list"] -->|"enforced"| B
  B --> C["that coder · one agent"]
  L --> H["the header"]
```

The preference is advice to the teammate; the list is the rule. The header reads that same list.

## What stays as it is

- A chosen coder that isn't ready is never swapped: the person hears what to run (FIX-3258).
- `coding: false`, or no repository, still means no coders at all.
- Reviews, checks, screenshots, modes and plan-only agents. The coder-selection goal keeps its legs on these.
- A run's settings are still frozen when it first starts, so a retry never changes them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Choosing who does a task: `assignee`, checked against the filer's delegates (`session-board`) | **Builds on.** It becomes the only way a coder is chosen |
| A worker's `delegates:`, and `all` | **Extends.** A list can carry exceptions, so taking one off `all` doesn't freeze the rest |
| One coder per agent: the Claude Code-style lab's worker files | **Builds on.** Teammates takes the same shape |
| `task-input-schema` · `taskInputSchema` | **Extends.** `model` becomes the filer's field; `harness` and `plan` leave the task |
| [FIX-2876 ER-2, ER-10, ER-11](../../epics/FIX-2876/DECISIONS.md#who-owns-what): only the server writes a task's agent, model and plan, and work below a coding run inherits them. FIX-2616 ER-2 rides on it for plan | **Superseded.** The filer writes the model; the coder settles the rest. Work handed on from a read-only run is no longer held to read-only; no agent we ship is given a way to hand any on ([FIX-3358](https://linear.app/fixpoint-labs/issue/FIX-3358)) |
| *Code with*, the `harness` setting and `TEAMMATES_HARNESS`, the kit's `defaultHarness`, `lock:`, settings carried from a run or a chain | **Removes.** Five other ways to choose an agent |
| [FIX-2876 D2](../../epics/FIX-2876/DECISIONS.md#d2): Teammates keeps one coder | **Superseded** by [D2](DECISIONS.md#d2) |
| [FIX-2879 D1](../FIX-2879/DECISIONS.md#d1) (a coder named in words is not used), [D2](../FIX-2879/DECISIONS.md#d2) (*Re-run on* moves the pick), [D3](../FIX-2879/DECISIONS.md#d3) | **Superseded** by [D1](DECISIONS.md#d1) and [D3](DECISIONS.md#d3). *Re-run on* files to the other coder |
| [FIX-2878 D1](../FIX-2878/DECISIONS.md#d1): a run's settings freeze at first claim | **Amended.** Agent and mode hold for the chain; model freezes per task, in the same session |
| [FIX-2878 D3](../FIX-2878/DECISIONS.md#d3): locks | **Superseded.** The agent needs no lock. A lock on `mode` or `model` goes too, and with it the one cap on a costly model |
| [FIX-3258 D3](../FIX-3258/DECISIONS.md#d3): no agent runs unless chosen | **Superseded in part** by [D1](DECISIONS.md#d1). Never swapping an agent is kept |
| [FIX-3295](https://linear.app/fixpoint-labs/issue/FIX-3295) (spec in review): the coding switch and *Code with* in a `coder` plugin | **Builds on** its `workerSettings` slot and its D3, so an edited list takes effect. Its one switch becomes the list of coders. **It is amended first**: it drops `composerControls`, the *Code with* move, and turning `all` into a written list. It also builds `delegatesExcept` and the one read below, since it ships first |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `preferredCoder`, a teammate setting | A coordinator's `fallback` delegate | `fallback` takes every message nobody fits, not only coding. Declared where Teammates already declares `icon` and `suggestions`; no Workforce change |
| `delegatesExcept`, a worker setting | `delegates` as a written list | A written list drops every later hire, and a conversation that already holds its own list never sees the change |
| One read of a teammate's effective delegates | `currentDelegates` | Extends it: at least five places work the list out separately today, and one tells the teammate who it can use |
| `effort` for Codex, in a model's `params` | `HarnessModel` params, as Claude Code and Cursor read them | Extends: Codex drops them today, and its model list names no effort levels |
| The hire approval names the agent and the delegates | The approval's message | Extends: it names the flow and tools only, and both now decide which agents can run |

| The debt | |
|---|---|
| **Removes** | The five ways above; `chosenHarness` and the "nothing chosen" refusal; Workforce's session fields written by a turn or by the server, the task stamp that carries them, and `settingsOnSave`, which nothing else in the repository uses; the picker and its models view. Closes [FIX-3193](https://linear.app/fixpoint-labs/issue/FIX-3193), [FIX-3140](https://linear.app/fixpoint-labs/issue/FIX-3140), [FIX-3197](https://linear.app/fixpoint-labs/issue/FIX-3197) |
| **Adds** | A second way to shape a delegate list, `delegatesExcept`. Permanent by design: `all` can't say "but not this one". Nothing is carried for old data: the `harness` setting, a `lock:` in a file, `teammates.coder` and coding tasks filed before the change are refused by name; a stored `lock` that holds only the agent, as every hire writes, is dropped on read, and any other is refused by name |
| **Leaves** | What may start a coder, beyond the list: consent at first use, asking through a teammate, read-only work handed on, model cost ([FIX-3358](https://linear.app/fixpoint-labs/issue/FIX-3358), in the security epic). Modes chosen per worker, read-only ones included ([FIX-3357](https://linear.app/fixpoint-labs/issue/FIX-3357)). Two task-input schemas in `harness-manager` ([FIX-3195](https://linear.app/fixpoint-labs/issue/FIX-3195)). Effort on task cards ([FIX-3341](https://linear.app/fixpoint-labs/issue/FIX-3341)) |

**Net: down.** Five ways to choose an agent become one, and the plumbing under them goes; two settings come in.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the named coder runs, else the
preferred one, never one taken off, and the header says which. If wrong: we ship a nicer label over the same confusion.

**[The debt](#whats-already-here-and-the-debt), net down:** five ways to choose an agent go. If
wrong: an app outside this repository that used a lock, `defaultHarness` or a turn's session fields
has to change.

1. **[D1](DECISIONS.md#d1) · The delegate list is the only permission; nothing asks first.** If wrong: a
   page a teammate reads talks it into using a coder you left on its list.
2. **[D2](DECISIONS.md#d2) · One coder per agent, and a task never changes coder.** If wrong:
   three near-identical workers to keep in step.
3. **[D3](DECISIONS.md#d3) · *Code with* goes; each teammate has a *Preferred coder*.** If wrong:
   people miss one-click switching for a single conversation.

**Open: none.** D1 is the one to weigh: it replaces a security decision from last week. What the list
doesn't answer goes to the security epic ([FIX-3358](https://linear.app/fixpoint-labs/issue/FIX-3358)).

Feature · `harness-manager` + `teammates` + `workforce` + `codex` + `shift-manager` · large · no epic · after FIX-3295 is amended and built
