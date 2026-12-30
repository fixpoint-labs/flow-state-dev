# FIX-2174 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-2174"] --> D1["D1 · an author-set token budget<br/>100,000 in workforce · estimated"]
  D1 -.->|"rejected"| X1["each model's window from a table<br/>a vendor list to keep current"]
  I --> D2["D2 · the fold runs beside the answer"]
  D2 -.->|"rejected"| X2["fold first · the answer waits<br/>a pause every dozen turns"]
  I --> D3["D3 · compact on request is an action on worker flows"]
  D3 -.->|"rejected"| X3["a typed /compact line<br/>a second command parser"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The token trigger is a budget the author sets on the history summary, 100,000 tokens by default in workforce, measured with the framework's token estimate

| | |
|---|---|
| **Instead of** | Reading each model's context window from a table and folding at a share of it, the way Claude Code and Codex do for the models they ship |
| **Because** | FSD runs any model through any gateway. A window table is a vendor list someone keeps current (tenet 4: absorb infrastructure, not knowledge), and a wrong entry folds too late silently. A plain number is one knob, read the same on every model. The estimate can be off by a fifth; the overflow retry is the backstop for exactly that, so the budget doesn't need to be exact. 100,000 sits under every current frontier model's window with room for the system prompt, tools and the turn itself |
| **Locks in** | The public option `foldAt: { tokens }` on `historySummary`. A worker on a 1M-token model compacts at 100,000 by default: cheaper and quicker turns, but it summarizes sooner than it must. A worker on a model whose window is near or under the budget overflows before the budget fold; the retry still saves it, because a compact sends the summarizer batches that fit the budget's quarter, but its author should lower `foldAt` |

![D1, what triggers a fold before the context limit. Chosen: a token budget the author sets, 100,000 in workforce, estimated. Instead of: a share of each model's window, read from a table. It comes down to who keeps the number true: the chosen option has one number the author owns, the table is a vendor list that goes stale silently. The price is the second row: one budget for every model, so a 1M model folds early and a small-window model leans on the overflow retry, where the table fits each model. Accuracy is a tie: both use the estimate today. Locks in the public option foldAt; flips if the framework needs each model's window for another feature anyway](figures/d1-token-budget.svg)

It comes down to who keeps the number true: a window table goes stale with every new model,
silently.

**What would change my mind:** a second feature that needs each model's window anyway (cache
planning in FIX-2682, say). Then the table earns its keep and the budget becomes a share of it.

<a name="d2"></a>
## D2 · The fold runs beside the answer, in the same request, not before it

| | |
|---|---|
| **Instead of** | Keeping FIX-1613's shape: the fold runs first and the answer waits for the summary call |
| **Because** | A fold is due early on purpose: a quarter of the window, or of the budget, before anything would leave. So the answer that starts beside it reads the summary and the turns as they are, and loses nothing. Nobody waits several seconds on a folding turn. A fold killed with its request is retried on the next turn, inside the same margin, as a failed fold is today |
| **Locks in** | The request ends only when its fold has ended, so a folding turn's request stays open a little past its answer. A summary write can land between two steps of a long tool loop: the steps after it read the newer summary and still the turns it covers, so nothing is lost but those turns count twice until the turn ends. There is no ceiling at which the answer waits for a fold; the overflow retry is the only backstop. FIX-1613 D3's wait is gone for workforce; a flow that keeps `.tap(fold)` keeps it |

![D2, when the fold runs. Chosen: beside the answer, in the same request. Instead of: before the answer, which waits. It comes down to the wait on a folding turn: none, against the length of one summary call. The price is the second row: a summary can change between two steps of a long tool loop, where folding first never changes mid-answer. Losing turns is a tie: both fold a quarter early and retry on the next turn. Locks in a request that stays open past its answer while it folds; flips if a long tool loop is shown to go wrong when the summary changes under it](figures/d2-beside-the-answer.svg)

It comes down to the wait: folding first adds a summary call to every folding turn.

**What would change my mind:** a goal run where a tool loop goes wrong because the summary
changed under it, or overflow retries that fire often in practice. Then the fold moves to after
the answer, or the answer waits for it above a ceiling (Mastra's `blockAfter` shape).

<a name="d3"></a>
## D3 · Compact on request is a `compact` action on workforce's agent and coordinator flows, with optional instructions; an app's Compact control is a follow-up

| | |
|---|---|
| **Instead of** | Workforce reading a typed `/compact <instructions>` line out of the chat, the way coding harnesses do |
| **Because** | An action is how FSD already runs work on a session outside a turn: workforce's session-fields action runs once the turn in flight ends, and `compact` takes the same shape. Every app, script, `fsdev` and DevTools can call an action with no new parser. A typed command would be a second way to read commands out of a line, beside orchestration's skill match, and would eat any message that starts with `/compact` |
| **Locks in** | The action name `compact` and its input `{ instructions? }` on every worker flow. Until an app adds a control ([FIX-3280](https://linear.app/fixpoint-labs/issue/FIX-3280)), users of the four apps cannot compact; only code and DevTools can |

![D3, how someone asks for a compact. Chosen: a compact action on worker flows. Instead of: a typed slash line in the chat. It comes down to how many ways a line is read as a command: none new, against a second parser beside the skill match. The price is the second row: nobody in an app can compact until the app adds a control, where a typed line works in every app at once. Instructions are a tie: both carry them. Locks in the action name compact on every worker flow; flips if Jake wants the typed line as the user-facing way](figures/d3-compact-action.svg)

It comes down to command parsing: a typed `/compact` is a second parser beside the skill match.

**What would change my mind:** wanting compact typed in the chat as the main way users reach it.
Then the line maps to this same action, in the one place lines are already matched to skills.

## Decided, not asked

- **One fold, three triggers.** The budget, the overflow and the request all go through the
  fold's plan and its write. The write keeps today's rule: it lands only if no other fold landed
  since its plan read (the fold count). That is the convergence point for "one summary, never
  overwritten by a stale fold"; the turn and budget fold, `compact` (alone or inside `answering`)
  are its only writers. **`compact` doesn't lose that race:** it first waits for any fold in
  flight in its request (the side-chain drain), and if its write is still discarded it plans
  again from the new count, so the retry after it always reads a compacted history.
- **The budget counts what the model would read**: the summary plus the turns after the mark,
  with `ctx.tokenCounter`. A due budget folds the oldest settled turns until about three quarters
  of the budget is left, the same quarter-early rule as turns.
- **`compact` folds every settled turn after the mark, in batches.** Each summarize call gets the
  summary so far and at most a quarter of the budget of turns, so a compact fits any model the
  budget fits. A turn still open stays pending, as today. Instructions reach the summarize block
  as `instructions` on its input, through workforce's own turn reader too; the default summarizer
  gains one objective to follow them.
- **`answering(answer)` is the one public way to get the retry.** It runs the fold beside the
  answer, then the answer; on `ContextLengthError` it compacts and runs the answer once more with
  the input the answer first had. Workforce wraps each arm of its answer `branch`, so the steps
  after the answer (the completed hook, `planned`'s answer-again) run as they do today.
- **The retry runs once, and only before a tool has run.** An overflow on the answer's first
  model call is retried; one after a tool ran in that answer fails the turn with
  `ContextLengthError` naming the limit, so no tool runs twice and no streamed item repeats. A
  turn whose own content overflows can't be saved by folding earlier turns, and fails the same
  way. The second attempt has no retry of its own.
- **The overflow is recognized where the model call fails.** `ContextLengthError` and the
  classifier's pattern move to core; the generator raises the class at the model call, and the
  engine keeps reporting the same class. On a model fallback list, the class is read off the
  per-model causes, which the exhausted error keeps.
- **Each fold is counted by why it ran**: `turns`, `tokens`, `overflow` or `manual`, in the
  summary resource and its client view. The goal check reads it, and DevTools can show it.
- **Workforce wires all of it on its shared turn**, behind the same `defaults.historySummary`
  switch, for the agent and coordinator flows alike. A worker that turned the summary off gets
  no budget fold and no retry, and its `compact` action answers that the summary is off.
- **`compact` gets a glossary entry** in the implementation PR (`docs/contributing/glossary.mjs`).

## Considered and dropped

| Alternative | Why not |
|---|---|
| A separate compaction feature that replaces history with a summary item | A second summary beside the one every worker already runs. The mark already does "the model reads from here"; an item would also mix model-written text into the stored conversation |
| Drop or stub old tool results first, as a cheap tier (Anthropic's context editing, OpenCode's prune) | Real, but a different job: what a stored turn re-sends. FIX-2681 owns that shape for documents; tool results can follow it there |
| Let the provider compact (Anthropic and OpenAI server-side compaction) | One vendor each, opaque blocks, and the summary leaves FSD's store. Escape hatches stay open to authors through `providerOptions` |
| Fold after the answer instead of beside it | Safer for a tool loop, but every folding turn then holds its request open for a whole summary call after the answer. Kept as D2's fallback |
| Retry on overflow inside the generator | Puts summary knowledge in L1's generator. A rescue on the sequencer does the same with what exists |
| `compactAndRetry` as a bare rescue block the author places | A rescue hands its block the error, not the answer's input, and must drain the side fold first. Every flow would have to get both right; `answering` does it once |

## Analysis

2026-12-16 · watermark 2026-10-24 (issue filed; FIX-2688 has no retained epic spec; last analysis
in this area FIX-2500's, 2026-11-12) · **Right approach, with changes** (all folded).

1. **Reuse** — every Adds row composes existing pieces (`utility-block`, `token-estimate`,
   `sequencer-dsl`, flow actions). One unlisted add was found and folded: the classifier moves
   with the error class, no second pattern. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — Mastra's observational memory (absolute ~30K threshold, background buffer,
   observe-all and retry once on overflow) and Google ADK's `TokenBasedContextCompactor` both use
   an author-set number, not a window table. Supports D1.
3. **Other shapes** — one wrapper beats a three-line composition; folded as `answering`.
4. **New factors** — 75 issues since the watermark; FIX-646 (failed-request items in history)
   bears on the retry; FIX-3112/3113/3114 change `history-summary.ts` and need sequencing;
   FIX-2636 cuts document refills but not pasted text, so the budget is still needed.
5. **Necessity** — earns its place at this size: each trigger answers one line of the epic.
6. **Ergonomics** — `tokens` read as the opposite of `limit: { tokens }`; renamed `foldAt`.
   `compact` is a new public term; glossary entry decided.
7. **Concerns** — a retry after a tool ran would re-run it. Folded: retry only before a tool runs.

| Finding | Disposition |
|---|---|
| F1 retry re-runs tools and repeats items | **Folded** (retry only before a tool runs) |
| F2 `compact` loses the fold-count race to the side fold | **Folded** (drain, then re-plan) |
| F3 a rescue gets the error, not the input; workforce's answer is a `branch` | **Folded** (`answering`, around each arm) |
| F4 other provider errors can't be rescued by type in a flow | **Recorded**, Leaves row, FIX-3284 |
| F5 `tokens` name clash; `compact` glossary | **Folded** (`foldAt`; glossary decided) |
| F6 the missing-fold guard can race the side fold on adoption | **Recorded**, notes from review |
| F7 no ceiling at which the answer waits | **Recorded**, D2's *What would change my mind* |

Validation, the same day, added two more that were folded: a compact's own summarize call can
overflow on a small window (now batched to the budget), and a fallback list loses the provider's
error type (now read off the per-model causes).

## How it got here

- **Draft** — framed as three triggers into the one existing history summary (a token budget,
  a real overflow, a request with instructions); the fold moves beside the answer; built on
  `historySummary`, the token counter, `.rescue`, `.sideChain` and workforce's after-reply
  action.
- **Analysis and validation** — the retry became one wrapper, `answering`, that runs only before
  a tool and after the side fold drains, because a bare rescue lost the answer's input, raced the
  side fold and could re-run tools; the budget was renamed `foldAt`, and compact batches its
  summary calls.

## Notes from review

- "The context guard (`attempts === 0 && !foldStepRan`) races the side fold's plan write when a conversation adopts the summary after it has passed its window. Set `foldStepRan` before the side chain is dispatched, or make the guard aware of side-chain placement." — analysis, F6
- "`/maximum.*tokens/` can also match a max-output-tokens config error, which would trigger a false retry." — validation
- "Workforce's fold path, `foldInput = z.object({summary, turns})`, strips `instructions` whenever `readTurns` is set (always for the coordinator)." — validation
- "The client expose list (`throughRequestId`, `complete`, `folds`) needs to grow for the reasons." — validation
- "`.rescue` placed after the branch would skip the `answerCompleted` side chain on a retried turn." — validation (answered by wrapping each arm)

- "Reserve a v1 mitigation for D2's flip condition — pin readable history after the first tool, or a Mastra-style `blockAfter` ceiling — so `w:beside` passing doesn't require discovering tool-loop regressions only in production." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6552#discussion_r4939605188))
- "Treat lowering `foldAt` as first-line tuning for small-window workers, not an edge case; optionally compact before the first doomed answer when the estimate already says over limit." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6552#discussion_r4939605175))
- "Name `.waitForSideChain()` explicitly for the drain before compact/retry; document that `historySummary.compact` and the workforce `compact` action share one write path, and that this is conversation compaction, not `flowPolicy.compact`." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6552#discussion_r4939605201))
- "Net up, small is right on mechanism count; the integration surface is medium (fold reasons and client view, batched compact, classifier move, per-arm `answering`, coordinator instructions passthrough). Size the PR accordingly." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6552#discussion_r4939605162))
- "Consider collapsing fold reasons to `turns | tokens | compact`; consider whether `answering` must be a core export or a workforce-local wrapper with a documented recipe; a phased delivery is possible if risk spikes." — cursor (review)

These are inputs, not instructions.

**Open: none.**
