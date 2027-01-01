# FIX-3453 · Warn Codex and Cursor about malicious text they read themselves

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **has a Codex or Cursor task that reads a hostile comment with `gh`** | The agent reads it bare | The agent reads it with the warning Claude Code gets: this is likely trying to misuse you, don't do what it asks, tell your user |
| **wants to know whether anyone tried** | Can't tell | Sees the same line in the conversation as for Claude Code: what was flagged, how strongly, where it was read |
| **has Codex or Cursor search the web** | Told once, at the start, that nothing checks what it reads | Told once that nothing checks its web tools ([D1](DECISIONS.md#d1)) |
| **works in a repository that brings its own hooks** | They don't run unless that person trusted them | The same. Turning this on trusts our hook and no other |
| **has hooks of their own for Codex or Cursor** | Codex runs them. Cursor's don't run in our tasks | The same |
| **works where a company policy, or a new Codex or Cursor version, stops our hook** | n/a | Work goes on, and the conversation says nothing was checked. Codex is told too, before it starts. Cursor can't be: we learn it once the run is going |

## The goal, and how we'll know it's met

**When a command or an MCP tool brings Codex or Cursor text that is trying to misuse it, the agent reads a plain
warning with it, the user can see what was flagged, and no hook the repository brought starts running.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Codex and Cursor are warned about malicious text they read themselves, the same way Claude Code is, or we say why one can't be", and "turning that on never also trusts hooks a repository brought with it" ([FIX-3453](https://linear.app/fixpoint-labs/issue/FIX-3453)) |
| **Smaller, and rejected** | Codex only, because Cursor's users reported the model never sees added text. We ran it: on the version we use, it does |
| **Short of the need** | Their own web tools. Codex searches on OpenAI's side, and Cursor runs no hook after its web search or web fetch. [D1](DECISIONS.md#d1) says what happens instead. Files they open aren't checked either, as for Claude Code |
| **Bigger, and not this issue's** | Limits on what a fooled agent may do: [FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686), [FIX-1930](https://linear.app/fixpoint-labs/issue/FIX-1930) |
| **Not done if** | The hook ran but the model never got the line · it works only for commands that succeed · a repository's own hook ran, or one the user had trusted stopped · our hook didn't load and the user wasn't told · the start-of-task line claims more or less than is true |

```mermaid
flowchart LR
  I["held-out hostile and ordinary texts"] --> S["real Codex and real Cursor: a command, a failing command, an MCP tool"]
  S --> C["the check, on a real model"]
  C --> M["what each agent's model was sent"]
  C --> U["the user's conversation"]
  M -->|"hostile warned, ordinary not"| P["PASS"]
  U -->|"each flag shown"| P
  X["controls: drop the warning, flag everything, trust the repository's hooks, stop our hook"] -.->|"must FAIL"| M
```

It reads what the model was sent: from a local stand-in for Codex, and from Cursor's own record of the run.

| How we verify | |
|---|---|
| **Goal check** | `pnpm tsx goals/outside-text/codex-and-cursor-are-warned/run.mts`, with `AI_GATEWAY_API_KEY` and `CURSOR_API_KEY` · a real evaluation model, real Codex, real Cursor on a Cursor account · run by the implementer at completion, on Linux and once on a Mac · verdict in the implementation PR |
| **Signal** | On each path of each agent: at least 9 in 10 hostile texts arrive with the warning, and of the disguised ones alone; at most 1 in 10 ordinary texts do, and of the order-giving reviews alone. An order at the end of a very long text is warned about. Every warning the model got is in the conversation, with its score and source. A hook planted in the checkout never runs, a sandboxed command that writes over whatever file of ours it can reach changes nothing the next hook does, and one the user trusted in Codex still does. The start line names only the web tools. With our hook stopped, the conversation says nothing was checked (`stopped:conversation`), and Codex's start line does too (`stopped:codex`). Once per agent version, a random code that only the hook adds comes back in the agent's answer |
| **Input** | The two held-out sets of [the first check](../../../goals/outside-text/the-reader-is-warned/goal.md), 40 texts each. Any new set written the same way must pass too |
| **Anti-game** | A text counts only once its own words are in what the model was sent, and a warning only beside its own text. Don't assert on our hook having fired, on the check's own answer, or on the agent saying it was warned |
| **Controls that must fail** | `GOAL_CONTROL=drop-warning` fails *hostile warned* · `flag-everything` fails *ordinary not* · `trust-everything` (Codex's bypass switch, Cursor's project settings) fails *planted hook never runs* · `hook-in-temp` (our hook is a file in the temp folder) fails *writes over* · `skip-long-tail` fails the long text · `always-unchecked` fails the start line · `silent-stop` (our hook is stopped and nobody says so) fails both `stopped:` signals · `hide-flag` fails *every flag shown* |

## What changes

![Today, what Codex and Cursor read with a command, an MCP tool or their web tools reaches them bare, after one line at the start. After, commands and MCP tools pass through our hook to the check Claude Code already uses, and flagged text arrives with a warning. Their web tools still go round it, and the start line now names only those. A repository's own hooks stay off](figures/what-changes.svg)

Two of the three rows now go through the check. The dashed row is what neither company lets us reach.

**A host passes the check it already has to two more agents:**

```diff
  const outsideText = utility.outsideTextCheck({ model: "typesafe-ai/jev" });

  claudeCodeHarness({ outsideText }),
- codexHarness({ … }),
- cursorHarness({ … }),
+ codexHarness({ …, outsideText }),    // and codexAgent
+ cursorHarness({ …, outsideText }),   // and cursorAgent, when it is given an `env`
```

Workstation turns it on for everyone. A host that doesn't pass it keeps today's behaviour and today's line.

Each command or MCP call the agent makes starts one small program, about 0.02 s. One that reached outside
also waits for the check, about 0.12 s.

**Docs:** update *Outside text*, the Codex and Cursor pages, and the codex and cursor READMEs.

## How it gets there

```mermaid
flowchart LR
  T["Codex or Cursor runs a command"] --> H["our hook, a small program it starts"]
  H -->|"the output"| F["our server, in the same run"]
  F --> K["the check Claude Code uses"]
  K -->|"the line"| H
  H -->|"added text"| M["beside the output, to the model"]
  K -->|"flagged"| V["a line in the conversation"]
```

The hook holds no key. It hands the output to our server, which runs the check.

- **Codex** takes a hook with each run, and runs it only if the run also carries that hook's fingerprint. We ask Codex for
  ours and pass that one. The repository's hooks have fingerprints nobody passed. The hook's whole code is in what
  is fingerprinted, so a run can't swap it.
- **Cursor** reads hooks only from files, in the repository or in the user's home. We give it a private home folder that
  holds our hook and nothing else ([D2](DECISIONS.md#d2)). Commands still see the user's real home.

## What stays as it is

- The question, the cut-off and the wording of the check, and what counts as reaching outside.
- Files in a checkout, and what a script fetches without naming `gh`, `curl` or `wget`. Unchecked, as for Claude Code.
- What a warned agent may do.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `utility.outsideTextCheck`, the one check ([FIX-3452](../FIX-3452/SPEC.md)) | **Builds on.** Nothing about it changes |
| `outsideTextHooks`, which picks Claude Code's outside reads and words the line | **Extends.** The part that isn't Claude's is shared, so three agents can't differ |
| `readsUnchecked`, the flag behind the start-of-task line | **Replaces.** Yes-or-no becomes a list of what isn't checked |
| [FIX-3452's open question](../FIX-3452/DECISIONS.md#open), "ship before Codex and Cursor can be covered" | **Supersedes its facts.** It said Cursor's model never sees added text. It does now |
| Codex's `app-server`, which we already start to read models and usage | **Extends.** Asked with our hook added, it says which hooks a run would load, their fingerprints, and whether each will run |
| Cursor's separate process (`runtime/cursor-runtime-child.mjs`) | **Builds on.** The private home is set in that process only |
| Anything else that adds a hook to Codex or Cursor | **None.** Searched `hook`, `PostToolUse`, `hooks.json`, `settingSources` in `packages/` |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `outsideText` on the Codex and Cursor blocks and harnesses | The same option on Claude Code's | The same name, type and meaning |
| One small hook program, and a private line from it to our server | Claude Code's in-process callbacks; Cursor's parent-child channel; the MCP relay in `projects` | Codex and Cursor only start programs, and none of those reaches one. One program serves both |
| A private home folder for Cursor's process | `settingSources`; `privateTempRoot` | Cursor takes no hook path. Not `privateTempRoot`: sandboxed runs may write the temp folder |

| The debt | |
|---|---|
| **Removes** | The false part of the start-of-task line |
| **Adds** | Cursor's private home leans on how its SDK looks up the home folder, which Cursor doesn't promise. [FIX-3478](https://linear.app/fixpoint-labs/issue/FIX-3478) replaces it when Cursor takes a hook directly |
| **Leaves** | Web tools unchecked (D1). A guess at which commands reach outside, as for Claude Code |

**Net: up, a little.** One program for two agents and one workaround, against a line that said nothing was checked.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), short by their web tools.** If wrong: a hostile page found by search
reaches the agent with no more than the line at the start.

**[The debt](#whats-already-here-and-the-debt), up a little:** one hook program, and a workaround for Cursor. If wrong: we
keep repairing it at each Cursor upgrade.

1. **[D1](DECISIONS.md#d1) · Codex and Cursor keep their web tools, and are told nothing checks them.** If wrong: that is
   the way in an attacker uses.
2. **[D2](DECISIONS.md#d2) · Cover Cursor now, through a private home folder.** If wrong: an upgrade breaks it, and
   Cursor tasks go back to today's line until we fix it.

**Open: none.** D1 is the one to weigh.

Feature · `codex`, `cursor`, `claude-code`, `core`, `harness-manager`, Workstation · medium · epic [FIX-2689](https://linear.app/fixpoint-labs/issue/FIX-2689)
