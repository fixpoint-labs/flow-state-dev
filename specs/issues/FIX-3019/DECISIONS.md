# FIX-3019 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. One decision and two
open questions are the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3019"] --> D1["D1 · read once at settle<br/>stored beside the answer"]
  D1 -.->|"rejected"| X1["each screen reads the answer<br/>loses a long report · registry can't parse"]
  I --> Q1["Q1 · earlier rounds and tasks<br/>one line each, opening on a click"]
  Q1 -.->|"not recommended"| X2["left out<br/>round 1's claims hidden from round 2's reviewer"]
  I --> Q2["Q2 · result first<br/>for every ended task"]
  Q2 -.->|"not recommended"| X3["coding tasks only<br/>two popup layouts"]
```

Solid edges are what you sign. Q1 and Q2 are open: merging the spec accepts the recommendation.

<a name="d1"></a>
## D1 · harness-manager reads the report once, when the run settles, and stores it beside the answer

| | |
|---|---|
| **Instead of** | Each screen reads the report from the stored answer when it draws, with one shared reader and nothing stored |
| **Because** | A registry review card is handed the review stop's data, read with `reviewDetail`. That data carries the answer cut to its **first** 8,000 characters, and the brief puts the report at the message's **end**. The registry has no harness-manager dependency, so it can neither parse nor read the run record's uncut message. A report written at settle, from the whole message, reaches every card that is handed the stop. Every app then stops parsing (tenet 5, one convergence point) |
| **Locks in** | `report`, and the `RunReport` parts `lead`, `changed`, `checks`, `notes` and `extra`, become published fields: written once on the run's output, carried by the review stop and the coding board. Changing them later costs a dual-read (BP-030) and a changeset for every app that reads them |

![D1 trade-off: read once at settle and written, chosen, beside each screen reading the answer. Decides it: a registry card gets only the stop data. Price: a published field on the output. Flips if the registry may import harness-manager and the stop carries the uncut message](figures/d1-read-once.svg)

It comes down to the first line: the registry card gets the stop's data, and nothing else.

**What would change my mind:** the registry is allowed to import harness-manager and the stop
carried the uncut message. Then one reader at draw time is enough, and nothing is stored.

## Open

<a name="q1"></a>
### Q1 · How earlier rounds and earlier tasks of a chain show in a task's feed

**Plain terms.** A task's popup shows its steps. After this change it shows only this task's own
work. Two things then need a place: the reports of earlier rounds (each Request changes starts
one, in the same run), and the earlier tasks of a follow-up chain, which share the run's session.

**The trade-off.** One line each keeps the history one click away, at the cost of a line per
round on screen and a small line component. Leaving them out is quietest, but a reviewer of
round two can't see what round one claimed.

![Q1 trade-off: one line each, opening on a click, recommended, beside leaving them out. Decides it: whether round 1's claims are one click away for round 2's reviewer. Price: one line per earlier round and task. Flips if nobody looks back at an earlier round](figures/open-earlier-rounds.svg)

**My recommendation:** one line each. An earlier round's line ("Round 1 report") unfolds in place
to its compact report. An earlier task's line ("Earlier in this run: <title>") opens that task's
own popup, so its feed is never drawn twice.

**What would change my mind:** you never look back at an earlier round. Then leave them out and
drop the round line.

**If wrong:** low. It is a display choice in one component, and one PR moves it either way.

<a name="q2"></a>
### Q2 · Does the result move above the steps for every ended task, or only for coding tasks?

**Plain terms.** Today a task's popup ends with its Result card, after every step. The issue
moves the result to the top for ended tasks. A teammate's task (not a coding run) also has a
result: its answer.

**The trade-off.** Every ended task gives one popup layout and one no-repeat rule: a request's
final message is the result, shown once at the top. Coding tasks only keeps a teammate's popup
reading top-down like a chat, but makes two layouts again.

![Q2 trade-off: every ended task, recommended, beside coding tasks only. Decides it: one popup layout. Price: a teammate's popup no longer reads top-down to its answer. Flips if teammate tasks are read like a chat](figures/open-result-first.svg)

**My recommendation:** every ended task. Consistency is what the issue asks for, and a
teammate's answer is what you open its popup to read.

**What would change my mind:** you read a teammate's task like a chat, top to bottom, and want
the answer last.

**If wrong:** low. It is the order of two sections in one component.

## Decided, not asked

- **`runReport` is the only reader of the report format.** It is the convergence point. Its
  callers are the settle (which writes `report`), `reviewDetail` and the coding board view (which
  fill `report` from `answer` for a record stored before this). No app and no registry component
  calls it; the goal check's *old-record* leg covers the fill.
- **The report is read from the whole final message**, before the 8,000-character cut. The
  `answer` cut stays as it is.
- **The feed is scoped by request, never by text.** The popup shows the items of the task's own
  requests: `run.requestId` and its earlier attempts' requests, which the board view exposes from
  the task's `spend.requests` (deduped; the listing has no ids today). A keyed item can move to a
  later request (`groupItemsByRequest`'s note), so the filter is tested on that case.
- **One fill helper.** Both readers fill an old record through one harness-manager export (name
  the implementer's) that calls `runReport`, so the two fills can't drift as `wholeReport` and
  `runReport` did.
- **Old records: one source per reader.** The coding board view fills `report` from the run
  record's uncut `finalMessage`. `reviewDetail` has only the stop's cut `answer`; when the report
  was past the cut, `report` stays empty and the card draws the cut answer compactly, as today. A
  known limit for old long records only; new records are read whole at settle.
- **In the review popup, the round under review is the report on top** (full). Earlier rounds of
  the same run are its round lines ([Q1](#q1)); nothing in the feed repeats the top report.
- **A round ends at its review stop, not at its request.** A revise continues the same request
  and attempt (the steer loop), so rounds are split at the review-stop items. The last assistant
  message before each stop is that round's report: the latest is the Result, an earlier one is
  its round line ([Q1](#q1)). An answered question or a steer inside a round is a step, not a round.
- **Four text levels**, everywhere a run report, a feed message or a worker reply draws: title
  `text-base` semibold; section label mono `text-xs` upper case; body `text-sm`; meta `text-xs`
  quiet. All Markdown a run, worker or tool writes uses `MarkdownText` `compact`, headings at body
  size. Chat messages keep document headings.
- **One check drawing per card.** `RunReportView` draws recorded checks first (they ran), then the
  run's own lines. `ReviewHold` stops drawing a separate `RunChecks` when it has a report.
- **The waiting cards read structured data**, never the hold's prompt string. The coding board
  carries `report` on a task while a review hold is open on it (today `detail` is filled only for
  the open popup's ended task), so a card needs no read of its own. The prompt text is unchanged
  for the Inbox and notifications.
- **Full and compact.** Full: the review popup, with Request fix and Follow-up as optional
  callbacks. Compact: the Result card, the waiting card, the unfolded result line and the
  registry's `ReviewHold`. The parts are exported too, so an app composes its own card from them.
- **Registry copies are byte-identical.** Teammates, Shift Manager, Kitchen Sink and the Claude
  Code-style lab copy `run-report`, `review-hold` and `message-response` from the registry.
  Teammates' drifted `message-response` is replaced by the registry copy.
- **Each PR reports its net app source lines**, registry copies excluded. Consolidation must
  shrink app code.
- **The review's foot is a slot, empty here.** `RunReportView` draws the report only; it draws no
  Accept, landing or cancel actions. Full density takes an optional `footer` slot that the review
  popup fills with today's `ReviewFooter` unchanged. FIX-3023 reshapes that foot and fills the slot.
- **Counts build on FIX-3018.** This spec draws no Files or commits counts of its own; the review
  popup keeps today's Files and commits, read on FIX-3018's base (PR #5963), which lands first.
- **Build order (Jake, 2026-11-30):** FIX-3018 first, then this, then FIX-3023.
- **Three PRs, on top of #5937 once it merges:** harness-manager (the reader, `report`, the fills,
  a changeset), then the registry (`run-report`, `compact`, `review-hold`), then Teammates (the four
  surfaces, feed scoping, the type scale, re-copies). The split is the implementer's to adjust.

## Considered and dropped

| Alternative | Why not |
|---|---|
| One shared reader at draw time, nothing stored | D1. Simpler, and it was the first draft. It loses a report past 8,000 characters and leaves the registry's cards raw |
| A fuzzier echo filter (normalized text, prefix match) | Still matches text: it misses a cut answer, each earlier round, and a run whose last item isn't its message |
| A Teammates-only report view | Shrinks Teammates, but the registry card stays raw in three other apps and the split comes back with the next copy |
| Keep the tail, or align the 8,000 and ~20,000 cuts | Either may still be worth doing for consistency, but neither gives a registry card a report it can draw without parsing, so neither replaces D1 |
| Structured data on holds | An orchestration contract change; the review stop already carries the data |
| Override Streamdown headings in the lab's theme | Changes chat messages too, where document headings are right |

## Analysis

2026-11-30 · watermark 2026-11-30 (issue filed; no epic) · **Right approach, with changes.**

1. **Reuse** — `reuse-review`: `report` **extends** #5937's `checks` path (one write on the
   output; the stop and the board project it); `lead`/`extra` **extend** `runReport`;
   `run-report` **extends** (moved from Teammates, reuses `RunCheck`); the registry `RunReport`
   type is **new**, by the registry's convention. The round lines compose from
   `groupItemsByRequest`. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — the Claude Agent SDK's `outputFormat` and the Codex SDK's `outputSchema`
   return a final answer as data. A later option; the contract is out of scope. **Recorded.**
3. **Other shapes** — a view computing `report` on read from the run record, storing nothing.
   Loses: the registry card reads the stop, which carries only the cut answer. D1 holds, on that
   reason. **Folded** (D1's reasoning corrected).
4. **New factors** — FIX-3022 and FIX-3023 touch the same popup and card; open PRs #5922, #5942,
   #5809, #5941 and #5946 touch the same files. **Recorded.**
5. **Necessity** — earns its place at this size; net down.
6. **Ergonomics** — `RunChecks` beside `RunReportView`, and `answer` beside `report`: the docs
   line says which to use. **Folded** into the docs line.
7. **Concerns** — a revise round is the same request, so rounds split at review stops, not
   requests; and the waiting card had no source for a report. Both **folded** (Decided, not
   asked).

## How it got here

- **Draft** — framed as one reader and one view for the run report; the report is read once at
  settle and stored, after weighing a draw-time reader, because the report sits past the
  answer's cut and the registry can't parse; builds on #5937, `runReport`, the registry's
  `RunChecks` and FIX-2848's lines.
- **Analysis and validation** — rounds split at review stops (a revise stays in its request);
  the board carries the report for a task waiting on review; D1 rests on the stop data the
  registry is handed, since the run record keeps the uncut message; the goal check grades parts
  against the fixture and gains result-first, reachable and an old-record control.

## Notes from review

- "Consider separating (a) persist `report` on output + stop as the hard decision from (b) extra schema fields and (c) board-list denormalization — unless waiting cards truly cannot reuse the same structured path as the open popup without (c)." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/5964#discussion_r4746521366))
- "Trim 'Decided, not asked' — three-PR ordering, per-PR line counts, byte-identical copies, and px table are fine Notes from review fodder unless they change product direction." — cursor ([review](https://github.com/fixpoint-labs/flow-state-dev/pull/5964#pullrequestreview-6121850779))

These are inputs, not instructions. Adopt, adapt, or discard; you owe no justification for
discarding one.
