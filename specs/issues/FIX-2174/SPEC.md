# FIX-2174 · Compaction: long conversations keep going without dropping history

**Spec** · [Decisions](DECISIONS.md)

## Who feels it, before and after

| Someone who… | Today | After |
|---|---|---|
| **pastes large documents or runs long tool output in a worker conversation** | The summary only folds by turn count (past about 38 of 50 turns). Ten big turns can fill the model's context first: the turn fails with a context-length error, and so does every turn after it | Once the turns the model reads pass about 100,000 tokens, the oldest are folded into the summary. The conversation keeps going |
| **sends a turn that overflows anyway** (one huge paste after the last fold) | The turn fails. Nothing recovers it | Every earlier turn is folded into the summary and the answer runs once more. When a tool already ran in that answer, or the turn alone is too big, it fails instead, and the error names the context limit. A tool never runs twice |
| **is in a long conversation when a fold is due** | That turn's answer waits for a summary call first, every twelfth turn or so | The answer starts at once. The fold runs beside it, in the same request |
| **wants to slim a conversation down but keep what matters** (an app, a script, a developer in DevTools) | No way to ask for it | Calls the worker's `compact` action with instructions, such as "keep the open decisions and the repo name". Later turns read a summary that keeps them |
| **scrolls back or audits the conversation** | Every message is stored and shown | The same. Only what the model reads changes; a fold never deletes an item |
| **builds a flow on core's `historySummary` without workforce** | Turn-count folds only | Sets `foldAt: { tokens }` and wraps its answer in `answering(...)`: the budget fold, the fold beside the answer and the overflow retry, in one line. Runs `compact` from any action |

## The goal, and how we'll know it's met

**A conversation keeps answering past the model's context limit, whether its turns are many or
large, still uses what was decided at the start, and can be compacted on request, with
instructions, by any app or developer, while every original message stays in storage.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's outcome ([FIX-2688](https://linear.app/fixpoint-labs/issue/FIX-2688)): "Older turns are compacted, not dropped. A manual compact is supported, and storage keeps the original items … When the context window overflows, the system compacts and retries instead of failing." Done when "a long worker conversation runs past its window with no lost thread and no overflow failure" |
| **Smaller, and rejected** | "The fold also counts tokens." It passes while one large paste still kills the conversation, and while nobody can compact on request. Three triggers (budget, overflow, request) is what every harness surveyed ships |
| **Bigger, and not this issue's** | A Compact control users press in each app ([FIX-3280](https://linear.app/fixpoint-labs/issue/FIX-3280)): here "on request" means a caller of the action. One cache break for all pending cleanup ([FIX-2682](https://linear.app/fixpoint-labs/issue/FIX-2682)), documents trimmed on a budget ([FIX-2681](https://linear.app/fixpoint-labs/issue/FIX-2681)), notices that never fold ([FIX-3051](https://linear.app/fixpoint-labs/issue/FIX-3051)) |
| **Not done if** | The overflow leg passed on a stubbed error, not a real provider's · an overflow was "recovered" by dropping turns instead of folding them · the retry ran more than once, or a tool ran twice in one turn · the conversation goes on but forgot the early decision · the folding turn's answer still waits for the fold · a second summary sits beside the history summary · a fold deleted or rewrote a stored item |

```mermaid
flowchart LR
  A["a workforce worker · real models · served as it ships"] --> S["three legs · big turns past the budget · a turn past a small model's limit · compact with instructions"]
  S --> R["the run record · each model call's input · the stored items · each reply"]
  R -->|"folds by reason · no failed turn · turn 1 out of the model's input · replies still use it · items unchanged"| P["PASS · goal met"]
  C["control · main before this change"] -.-> S
  R -.->|"under the control"| F["must FAIL · no budget fold · the overflow turn errors · no compact"]
```

The check reads the summary resource's fold reasons, what each model call was sent, the request
outcomes and the replies, never the summary's words.

| How we verify | |
|---|---|
| **Goal check** | `goals/history-window/keeps-going-past-the-context-limit/`, on a workforce agent worker flow served as it ships, real models through the AI Gateway (`goalModel`). Run by the implementer at completion; verdict in the implementation PR. 3 of 3 runs of each leg |
| **Legs** | **Budget**: a decision in turn 1, then turns that each carry a generated document of about 25,000 tokens, on a large-window model. **Overflow**: the same on a model whose window is under the 100,000 budget (the implementer picks one on the gateway and names it in `goal.md`), so the overflow comes first. **Manual**: a fact mentioned once in passing inside filler, then the `compact` action with instructions to keep it |
| **Signal** | `w:budget` a fold with reason `tokens` ran before turn 10 (a turn fold can't run before turn 38), and after it the answer model's input holds no turn-1 message · `w:beside` in a folding turn the answer's first model call starts before the fold's summary call ends · `w:overflow` one model call ended in the provider's real context-length error, exactly one retry followed, the turn settled with an answer, and the retry's input held the summary, not turn 1 · `w:manual` a fold with reason `manual` ran · `w:answer` the last reply of each leg names the turn-1 decision (and, in the manual leg, the kept fact) while the model's input holds neither raw · `w:originals` a guard: every stored item reads the same before and after each fold, and the session has one summary resource |
| **Input** | The decision, the fact and the documents are drawn at run time; the final questions never contain their answers. Any draw must pass |
| **Anti-game** | The overflow is a real provider's error, never a thrown stub. Nothing asserts on the summary's wording. Turn 1 being out of the model's input is read from the recorded model calls, so a decision still in the raw window can't pass. An empty read is CAN'T TELL, not PASS |
| **Control that must fail** | `main` before this change (`GOAL_COMMIT=<base sha>`), same draws. It must report FAIL by name, not crash: `w:budget` (no `tokens` fold before turn 10), `w:overflow` (the turn ends in `context_length_error`), `w:manual` (no `compact` action). Shown in the PR before the PASS |

## What changes

![Today and after. Today the history summary folds by turn count before the answer, which waits; nothing else triggers a fold, an over-limit call fails the turn, and nothing compacts on request. After, the same summary has three ways in, all through one fold: a token budget, beside the answer; an over-limit answer, which compacts every earlier turn and answers once more; and a compact request with instructions. The stored items are untouched in both](figures/what-changes.svg)

Read the middle column: three triggers, one fold, one summary. Nothing new stores history.

**What a flow on core writes:**

```diff
 const earlier = utility.historySummary({
   summarize: utility.summarizer({ name: "earlier-turns", granularity: "detailed" }),
+  foldAt: { tokens: 100_000 },
 });

 sequencer({ name: "chat", inputSchema })
-  .tap(earlier.fold)
-  .step(answer);
+  .step(earlier.answering(answer));
```

**What an app sends to compact a worker conversation:**

```diff
+ await client.actions.run(workerFlow, "compact", {
+   sessionId,
+   input: { instructions: "Keep the open decisions and the repo name." },
+ });
```

**Docs:** extend `apps/docs/docs/reference/utility-blocks.md` → `historySummary` (`foldAt`,
`answering`, `compact`, folds never delete), `reference/errors.md` (`context_length_error` is now
raised at the model call and can be rescued in a flow), `reference/generators.md` (one line on the
same), `reference/workforce.md` → *Conversation window* (the 100,000-token default, the fold beside
the answer, the `compact` action), `reference/worker-md.md` (`defaults.historySummary` also turns
these off), and the core and workforce READMEs. No new page.

## How it reaches the model

```mermaid
flowchart LR
  T["a worker turn"] --> W["answering · wraps the answer"]
  W --> F["fold · beside the answer<br/>turns or tokens due"]
  W --> A["answer generator"]
  A -->|"over the limit · no tool ran yet"| C["compact · waits for any fold · folds every settled turn"]
  C --> A2["answer · once more · same input"]
  X["compact action · instructions"] --> C
  F --> S["summary resource · mark · folds by reason"]
  C --> S
  S -->|"summary as context · history after the mark"| A
```

Every path writes through the one fold, and the answer reads the summary the same way it does
today. Core knows nothing about workforce; workforce wraps its answer and adds the action.

## What stays as it is

- The stored conversation. A fold moves the mark the model reads from; it deletes nothing.
- The 50-turn history window and its quarter-early turn fold (FIX-1613), and the default summary
  and its off switch, `defaults: { historySummary: false }` (FIX-2500), which now turns all of
  this off.
- Memory tiers, `consultSessionHistory`, and coding harnesses, which compact themselves.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Whatever keeps one conversation's earlier turns in view | **One way, and this extends it.** Core's `historySummary` (`utility-block`). Searched `summar`, `compact`, `fold`, `window`, `overflow`, `context_length` across `packages/`. Memory's digest summarizes facts across sessions; `consultSessionHistory` reads another conversation; orchestration's `flowPolicy.compact` is a stub over a task ledger, not a conversation. This would be the first way to compact on request or on overflow, and it rides the existing summary |
| `token-estimate` · `ctx.tokenCounter`, `estimateTokenCounter` | **Builds on.** The budget is measured with the counter history reads already use |
| `sequencer-dsl` · `.rescue`, `.sideChain`, the side-chain drain | **Builds on.** `answering` is composed from them: the fold as a side chain, the retry as a rescue that drains it first |
| Engine's `ContextLengthError` and `classifyProviderError` | **Moves to core, with its pattern.** Today the class is set only after the request fails, so nothing in a flow can catch it. The generator raises it at the model call; the engine reports the same class |
| `flow` actions · workforce's after-reply action shape (`AFTER_REPLY_CONCURRENCY`) | **Builds on.** `compact` runs once the turn in flight ends, the same way, on the agent and coordinator flows |
| [FIX-1613 D3](../FIX-1613/DECISIONS.md#d3): the fold runs at the start of the turn, in quarter-window batches | **Amended** by [D2](DECISIONS.md#d2): the fold no longer runs ahead of the answer, as that card's *Locks in* said FIX-2174 would. Its quarter-early batches stay, as the turn trigger. A flow that `.tap(fold)`s keeps working and keeps waiting |
| [FIX-2500 D1](../FIX-2500/DECISIONS.md#d1): the default summary is the Teammates summarizer | **Kept.** It gains one objective: follow `instructions` when a compact passes them |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `foldAt: { tokens }` on `historySummary` | `token-estimate` · `limit: { tokens }` on a history read | A read limit drops turns silently; the budget folds them first, measured by the same counter. Named `foldAt` so it never reads as the drop-limit |
| `answering(answer)` from `historySummary` | `sequencer-dsl` · `.sideChain` + `.rescue` written by the author | Composed from them. One wrapper, because a bare rescue hands its block the error, not the answer's input, and the retry must drain the side fold first. Getting that right in each flow is the debt a wrapper avoids |
| `compact` from `historySummary` | The existing `fold` sequencer | Composed: the fold's plan forced to take every settled turn, in batches that fit the budget, plus optional instructions. The same write path |
| Fold counts by reason in the summary resource | The resource's `folds` count | Extends the existing record so a check, and DevTools, can tell a budget fold from an overflow fold |
| Workforce's `compact` action | `flow` actions; a typed `/compact` line | Composed from the after-reply action shape. A typed command would need a new parser ([D3](DECISIONS.md#d3)) |

| The debt | |
|---|---|
| **Removes** | The wait before every folding turn's answer. Engine's own `ContextLengthError` definition (one class, in core) |
| **Adds** | Three public names on core's summary (`foldAt`, `answering`, `compact`), one error class exported from core, and one action on worker flows: permanent by design. The budget is an estimate, not the provider's count: [FIX-3281](https://linear.app/fixpoint-labs/issue/FIX-3281) records each call's reported input tokens so the trigger can use them |
| **Leaves** | Notices that count toward the window ([FIX-3051](https://linear.app/fixpoint-labs/issue/FIX-3051)). Folds still break the prompt cache once each ([FIX-2682](https://linear.app/fixpoint-labs/issue/FIX-2682)). The other provider errors are still typed only after the request, so a flow can't rescue them by type ([FIX-3284](https://linear.app/fixpoint-labs/issue/FIX-3284)). `flowPolicy.compact` stays a stub; when built it takes the same summarize block ([FIX-482](https://linear.app/fixpoint-labs/issue/FIX-482) owns the "one home" rule) |

**Net: up, small.** No new mechanism and no second summary, but four public names on the one
that exists and a workforce action; the turn's wait and a duplicate error class go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** three triggers, one summary,
proved on a real provider's overflow; on request means a caller of the action, not yet a button.
If wrong: we ship a budget that still lets one paste end a conversation, or hold the issue for app
buttons it was never meant to ship.

**[The debt](#whats-already-here-and-the-debt), net up, small:** four public names on the
existing summary and one action; the turn's wait and a duplicate error class go. If wrong: a
second compaction path grows later beside this one.

1. **[D1](DECISIONS.md#d1) · The trigger is a token budget the author sets, 100,000 in
   workforce, measured by estimate.** If wrong: a 1M-token model compacts sooner than it must,
   or a model with a window near the budget overflows first and leans on the retry.
2. **[D2](DECISIONS.md#d2) · The fold runs beside the answer, not before it.** If wrong: a long
   tool loop reads a summary that changed under it mid-turn.
3. **[D3](DECISIONS.md#d3) · Compact on request is a `compact` action on worker flows; an app's
   Compact control is a follow-up.** If wrong: users of the four apps can't compact until an app
   adds the control.

**Open: none.** D1 is the one to weigh.

Feature · `core`, `engine`, `workforce` · medium · epic FIX-2688
