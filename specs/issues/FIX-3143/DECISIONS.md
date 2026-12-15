# FIX-3143 · Decisions

[Spec](SPEC.md) · **Decisions**

The route is the owner's (Jake, Dec 10): the board's reporter rides `SESSION_HOOK_FILLS`, no
per-installation ledger, one carrier only, and the midway teller moves onto
`orchestration.midwayQuestionAsked`. Two calls are left, and they are the sign-off surface.

## The tree

```mermaid
flowchart TD
  I["FIX-3143 · carrier route, owner Dec 10"] --> D1["D1 · the ledger carries its two points"]
  D1 -.->|"rejected"| X1a["each writer places them · a new writer misses the report"]
  D1 -.->|"rejected"| X1b["askers place midway, ledger places undeliverable · two rules for one job"]
  I --> D2["D2 · taskUndeliverable is its own point"]
  D2 -.->|"rejected"| X2["raise taskSettled again · its fills throw to resend, and nothing resends"]
  I -.->|"owner rejected, Dec 10"| X0["build the ledger per installation"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The ledger carries its two hook points, and the flow's walk finds them wherever the ledger is declared

| | |
|---|---|
| **Instead of** | Each block that ends a task or asks a question places the point as its own child (`h.handler()`), as `taskSettled` is placed. Or a split: the two askers place `midwayQuestionAsked`, and only the undeliverable point rides the ledger |
| **Because** | A hook fill reaches only a placement the flow's walk finds. An ending is written from any block that holds the ledger (the claim gate, the result recorder, a cancel tool, the filer's pass), and the question from any caller of `askMidway` (the task tools, harness-manager's ask step, tests). The one thing they all share is the ledger they declare, so the ledger is the convergence point (tenet 5). The split would leave two placement rules for one job, and the undeliverable half needs the ledger rule anyway |
| **Locks in** | A rule in core: a task collection may carry hook blocks, and every flow that declares it places them, taking kit fills only (no placing block, so no config or capability fills). A writer added later gets both moments without knowing they exist. Moving back to explicit placements means visiting every writer. It amends the FIX-3130 note *No raise outside a declaring block* |

![D1 trade-off: the ledger carries its two points, chosen, beside each writer placing them. Decides it: a writer added later. The price: core learns one placement rule. Locks in a core rule that a task collection's hook blocks are placed wherever it is declared; flips if endings converged on one block](figures/d1-ledger-carries.svg)

It comes down to a writer added later: with explicit placements, it silently reports nothing.

<a name="d2"></a>
## D2 · A failure no conversation hears gets its own point, `orchestration.taskUndeliverable`, not a second raise of `taskSettled`

| | |
|---|---|
| **Instead of** | Raise `orchestration.taskSettled` for an undeliverable notice too, with a flag in its value |
| **Because** | `taskSettled`'s contract is that a fill throws to keep the notice owed, and the notice is resent until the fill passes; that is how a failure report is made exactly once. An undeliverable notice is already settled, and nothing resends it. Every `taskSettled` fill (the subscriptions teardown, an app's own) would also start running for an ending no filer heard. The difference is in what the mechanism does, not a flag |
| **Locks in** | A second ending point in orchestration's internal surface, with the same value as `taskSettled` (`notice`, `task`, `board`). Its fills run once and are never retried: a report the intake does not take is logged and lost, as today. **Accepted loss, kept from today:** if the report write throws or is refused, that failure has no report while its board remains. The goal says so; a durable retry is not this issue. Not exposed on `workforce.slots.hooks` |

![D2 trade-off: its own point, chosen, beside raising taskSettled again. Decides it: whether the notice is resent. The price: one more point name. Locks in a second ending point whose fills run once; flips if taskSettled dropped its resend-on-throw contract](figures/d2-own-point.svg)

It comes down to the resend: a `taskSettled` fill that throws here waits for a resend that never comes.

## Decided, not asked

- **Orchestration raises `taskUndeliverable`,** at both sites that settle a notice undeliverable
  (the ending's write, the pass's age-out), right after the board's `onUndeliverable`, with the
  board it read the row from. The board no longer guesses its session from birth state. That is
  what makes an aged-out failure report: in a conversation's own pass, birth state names no board
  (`boardSessionFromBirthState` returns nothing there), so today it reports nothing. The epic's
  specs say it does; this makes them true. The implementer reproduces the zero first.
- **One value builder.** `taskUndeliverable` takes `taskSettledValue(...)`'s value, so the
  Workforce fill is `reportTaskFailure(ctx, value, "conversation-board-undeliverable")`, which
  keeps the errored-and-conversation-ledger filter in one place. Unlike `taskSettled`'s fill it
  does not throw on `not-taken`.
- **Neither raise fails what it follows.** A failed fill is logged; the write that committed, the
  pass, and the question all stand, as today's `try` blocks already do.
- **`askMidway` raises `midwayQuestionAsked`** with `{ boardId, task, holds }` from the committed
  row, outside `runOnce`, only when the row has a filer. A durable replay raises again by the same
  hold ids, so the fill's send stays idempotent per hold, as `sendQuestionToFiler` is now. The
  raise runs the carried hook block as a traced child of the asking block at a path keyed by the
  board, the task and the hold ids, so a replay finds its recorded run.
- **Where the carried hook blocks sit in the walk.** Each is a placement with no placing block, so
  it takes kit fills only. A block's or a capability's `hooks` config that names either point is
  refused when the flow is built, by `resolveHookFills`' existing "places no hook block" refusal;
  nothing is silently ignored. The placement rule is core and general, but only a collection that
  declares hook blocks carries any: the conversation ledger carries both points, the plan ledger
  (`conversationDelivery(PLAN_LEDGER_ID)`, `notices: false`) only `midwayQuestionAsked`, and no
  other task collection (an app's, a test ledger) gets a placement.
- **One runner for both raises.** Both raise sites call the one core helper the Adds row names,
  which runs the carried hook block as a traced child on `raise.ts`'s path rule, the runner
  `hook(fill, value)` uses. Orchestration supplies only the point, the value and the site's key;
  it builds no path from `JSON.stringify` keys and no `JSON.parse(JSON.stringify(...))` clone of
  the task.
- **The fill reads its flow from the running request.** `midwayQuestionFill(installation)` tells
  only for the conversation and plan ledgers, only on a flow whose message entry hears messages,
  with `ctx.flow`'s kind; otherwise it warns, as the board does now. Every flow that asks today
  spreads `installation.session()` (the worker flow, the coordinator, `coder-flow.ts:696`).
- **The board's `onUndeliverable` keeps its line** to the conversation. It is the board's own text,
  not a neighbour's, and `count.mts` row 13 counts the field; the count stays 8.
- **Not on the kit's hooks slot.** Workforce's own fills reach both points. Opening them to apps
  and plugin `hooks/` folders is a later ask, and it would ride the same carrier.
- **Names.** `orchestration.midwayQuestionAsked` is the owner's. Its "Asked" trips the glossary's
  `ask-symbol` rules, so the implementation PR adds an exemption entry for it. `taskUndeliverable`
  follows `taskSettled`.
- **Convergence points.** Undeliverable: three sites write an undeliverable record.
  `createDelivery`'s settle and `payBoardDebts`' age-out raise the point. The third, a refused
  turn (`refused-session.ts`), already reports through `reportTaskFailure` from Workforce before
  it settles, and does not raise, or it would report twice. Midway: `askMidway` is the one
  write that opens a midway question; every caller goes through it.
- **Retained specs.** The implementation PR replaces each "known debt until the conversation ledger
  is built per installation" line in FIX-3130, FIX-3136 and `hooks.md` with one saying FIX-3143
  paid it, and points `goals/closure-hooks/` b:no-board-import and the two shift-manager
  `no-question-message` controls at the new code.
- **Changeset:** `@flow-state-dev/orchestration`, minor: `DeclaredDelivery.onMidwayQuestion` is
  removed; a Workforce installation needs nothing.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Build the conversation ledger per installation (the issue's title) | Owner, Dec 10: the carrier is acceptable. About 19 files and public signatures for the same outcome |
| A reporter function on session config | A second carrier. Owner and the Teammates and plugins coordinator: `SESSION_HOOK_FILLS` only |
| A module-level reporter the kit sets at install | Module-global state; the hook registry is per flow by rule |
| PR #6484's own raise helpers in orchestration, building paths from `JSON.stringify` keys | A second way to run a hook block beside `hook(fill, value)`. One raise helper beside the walk rule in core, used by both points |
| PR #6484's narrower undeliverable value (`ending: "errored"`, a bare `session`) and a second report fill | Duplicates `reportTaskFailure`; the `taskSettled` value carries the board already |
| PR #6484's board-side choice of session (`row.filer` against the running session, else birth state) | Workforce guessing what orchestration knows. Orchestration names the board it read |
| PR #6484 adding `midwayQuestionAsked` to `WORKFORCE_HOOK_POINTS` | New public slot key nobody asked for |

PR #6484 had the same walk rule as D1, and it was right about the age-out gap. Its tests are
evidence for both. The spec takes those two and drops the rest of its shape.

**Open: none.**

## Analysis

2026-12-15, watermark `d45d61aa3` (origin/main). Run in-session: this worker could not dispatch
a fresh analyst, so it is the author's own pass and weaker evidence than the skill asks for.

- **Verdict: right approach**, on the owner's route.
- **Right goal:** yes; the aged-out report widens it, and the sign-off says so.
- **Reuse:** the fills reuse `reportTaskFailure` and `sendQuestionToFiler`; the value reuses
  `taskSettledValue`. Each Adds row names what it considered.
- **Other shapes:** placement per writer, the split, and `taskSettled` again; all in the tree.
- **New since:** PR #6484 closed unmerged; FIX-3166's carrier constraint.
- **Should it exist:** yes; the owner decided it, and it removes two attach paths.
- **Major concern:** D1 is a core rule for one package's use. Recorded as the one to weigh.

## How it got here

- **Draft** — the board's two delivery moments become hook points the ledger carries, filled by
  Workforce on `SESSION_HOOK_FILLS`, per Jake's Dec 10 carrier decision; built on `taskSettled`'s
  value and fills, with PR #6484 read as evidence, not direction.

## Notes from review

- Cursor, [4935610925](https://github.com/fixpoint-labs/flow-state-dev/pull/6497#discussion_r4935610925): "`midwayQuestionFill(installation)` is the only factory in the diff hunk. If `installation` is required only to reach the same session/message wiring the mark uses today, a one-line note in DECISIONS would help implementers avoid an unnecessary factory." Recorded answer: the factory is needed as drafted, because `sendQuestionToFiler` takes the installation to send as, as `routineSeedFill(installation)` does in the same list. If the fill can reach the installation from the running request, a static fill is the implementer's call.
