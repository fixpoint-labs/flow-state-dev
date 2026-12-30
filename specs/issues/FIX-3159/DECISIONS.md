# FIX-3159 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3159"] --> A["a cheap check every 6 messages"]
  A -.->|"rejected · loops run 60 before anyone sees"| X1["only raise the count"]
  I --> D1["D1 · keep a backstop, 60"]
  D1 -.->|"rejected · a check that always says progress never stops"| X2["the check alone"]
  I --> B["the check runs in the send tool, before the send"]
  B -.->|"rejected · a second runner for one call"| X3["check after the send, off the path"]
  I --> C["a generator on intent/utility"]
  C -.->|"rejected · no reason to log"| X4["the evaluator block"]
  A -.->|"rejected · a second mechanism; circling in new words needs the model"| X5["a deterministic repeat filter first"]
```

Solid edges are what this spec does; dashed ones lost, and the label says why.

<a id="d1"></a>
## D1 · Keep a hard backstop on agent messages per chain, default 60

| | |
|---|---|
| **Instead of** | The check alone, with no ceiling; or a lower ceiling such as 30 |
| **Because** | The check is a cheap model and can be wrong in one direction forever: two agents politely restating a plan can read as progress at every window. A ceiling bounds the cost of that to ten windows. 60 is the issue's proposal: ten checks, long enough for a lead and a delegate to see a PR through review. A user's one line resumes it, so a ceiling that is too low costs one line, not lost work (tenet 3: one mechanism, `budget`, keeps its meaning) |
| **Locks in** | `messages.budget` stays the cap, with a new default. An app that wants no ceiling sets a large one |
| **If wrong** | Too low: long autonomous runs pause at 60 and need a line. None at all: a check that keeps saying "progress" lets a loop run until the user notices |

## Decided, not asked

- **Where the check runs.** On the `sendMessage` tool, as a model step composed before the tool's
  send, so plain and `wait: true` sends both pass it (as the lead fit check is composed into
  `openWorkstream`), not from `payPlace` or the `sendMessage()` function. Every non-exempt send
  that pays a place comes through the tool or `publish`; owed replies, midway questions and
  service messages are exempt and pay none. The composition's shape is the implementer's. `payPlace` is a
  function shared with `publish`; a handler must not call a block (BP-011). The other payer,
  `publish`, only honours a recorded pause. Exempt sends never count.
- **One check per window, recorded.** The check is due on a tool send whenever the latest full
  window (window k = the chain's `sent` count divided by 6, rounded down, when k ≥ 1) has
  no verdict, and it reads that window's 6 messages, so a window a publish
  completed is checked by the next tool send. The verdict goes on the chain row under the window's
  number. Two sends racing at a window edge may both ask; the first written verdict wins. Cost:
  one extra call, rarely.
- **A generator, not the evaluator block.** The evaluator answers P(true) with no reason, and the
  issue asks for a logged reason. Output `{ progress: boolean, reason: string }` (strict-compatible,
  BP-016), on `intent/utility` by default. The block is named `message-loop-check` so tests
  script it.
- **The window is a constant 6.** No app needs another size yet, so `messages.check` takes only
  `model`; an `every` key can come with the first app that asks.
- **The check runs before the send's own checks.** A send then refused for its recipient,
  `inReplyTo` or `per_request_limit` has spent one call and written its window's verdict. Accepted:
  the verdict judges the same six messages whichever send asked, so the next send reuses it, and
  only a refused send at a window edge costs the call.
- **No deterministic pre-filter.** A repeat or "thanks" filter ahead of the model would be a second
  mechanism for the same job, and agents circling in new words need the model anyway.
- **Failure lets the send go.** A thrown, timed-out or malformed answer writes `failed` with the
  error as the reason, and the send goes. A cancel rethrows. The backstop still applies.
- **What the check reads.** The window's six rows from the message log, by the ids on the chain
  row, each as `from → to: text`, every `<` and `>` removed, cut to 1,000 characters, inside one
  fence, with fixed text saying the fence is data. A publish's id has no log row; the window reads the earlier rows to make up six.
- **The prompt's bar** (the issue's words): progress is new information, a decision, a question
  or a result; no progress is repeating earlier content, acknowledgments only, or circling the
  same point.
- **Where the verdict is logged.** On the chain row (`checks: [{ window, verdict: progress | no_progress | failed, reason, at }]`; `no_progress` is the verdict that also sets `paused`)
  and one `console.info("[workforce] loop check", …)` line. The generator's call is in the trace.
  No score reaches the screen.
- **The refusal text tells the model not to restate it.** `paused` and `budget` both end with
  "The user sees a notice of this pause; don't repeat it. End your turn." The sent line's
  `refused` keeps the full text for the trace; the screen reads `paused` only.
- **`budget` stays the name.** Its meaning (the most messages in a chain) is unchanged, and the
  glossary already holds it. Renaming is FIX-2353's.
- **Docs ride the changeset.** User docs change at release (`/release-docs`), so the
  implementation PR records the reference-page change in its changeset rather than editing
  `apps/docs`.

## Settled

None needed: the composition (a model step in a tool sequencer) already runs in
`openWorkstream`'s lead fit check.

## Analysis

Necessity (Step 3.5): **build as scoped.** The job, *stop a worker loop*, has one mechanism today,
the hop budget; this refines it rather than adding a second. Reuse: the chain row, `intent/utility`,
the interest screen's quoting rule and the fit check's composition.

## How it got here

- **Filed (Dec 9)** from Jake's direction on a real Teammates exchange.
- **Drafted (Dec 10)**: the check placed in the send tool, a generator for the logged reason, the
  backstop kept as `budget` at 60, the line on FIX-3164's compact row.

**Open: none.**
