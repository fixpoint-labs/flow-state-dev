# FIX-3299 · Decisions

[Spec](SPEC.md) · **Decisions**

The two calls this issue makes. The verbs themselves are the epic's ([D2](../../epics/FIX-3298/DECISIONS.md#d2)),
and are not reopened here.

## The tree

```mermaid
flowchart TD
  I["FIX-3299"] --> D1["D1 · the tool list and the text, no judge"]
  D1 -.->|"rejected"| X1["refuse an ask a delegate could answer · a hidden model call"]
  I --> D2["D2 · a synthetic held-out pool, now"]
  D2 -.->|"rejected"| X2["wait for the transcripts · no check until they come"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · An ask for work is refused by the tool list and the text, never by a judge of its content

| | |
|---|---|
| **Instead of** | The issue's first wording: refuse or redirect an ask when a delegate takes that kind of work. Deciding that needs a model reading the ask against every delegate's description |
| **Because** | A judge is a hidden model call on every ask, and its mistakes are silent: a real question to the person refused, or work quietly moved. The epic rejected the same shape for one routing tool ([D2](../../epics/FIX-3298/DECISIONS.md#d2)). What can be refused by name is: `replyRequested` and `wait` on a `tell`. The rest is the tool list and the text, which FIX-3300 makes smaller |
| **Locks in** | A model can still ask the person for a teammate's work. Only the prompts and the goal check stop it, and the check is the alarm. The ask tools' text names the roster's delegates ("researcher finds facts; file a task") from `listDelegates`, so a new teammate is named without a prompt edit |

![D1 trade-off: the tool list and the text, chosen, beside a judge that refuses an ask a delegate could answer; decided by what a wrong call costs the person; the price is that a model can still mis-ask, and only the goal check sees it](figures/d1-no-judge.svg)

It comes down to a wrong call: a judge's mistake blocks a real question and says nothing.

**What would change my mind:** the goal check, after FIX-3300, still shows models asking the person
for a teammate's work at a rate the text can't fix. Then a refusal on a narrow, nameable case (an
ask whose prompt names a delegate) is weighed.

<a name="d2"></a>
## D2 · The goal check runs on a synthetic held-out pool, now

| | |
|---|---|
| **Instead of** | Waiting for the owner's plugin-testing transcripts, which were asked for and never arrived |
| **Because** | Every later child keeps this check green. Without it, FIX-3300 to FIX-3306 land with nothing proving the behaviour holds. The chief of staff's prompt names the cases (facts and copy) and today's `main` fails on them, so a pool written from those cases is a real control |
| **Locks in** | The check proves the cases we wrote, not the cases Jake saw. The closure writes its own sealed pool, so this one can be tuned against without gaming the epic's goal ([FIX-3317](../FIX-3317/SPEC.md)) |

![D2 trade-off: a synthetic held-out pool now, chosen, beside waiting for the transcripts; decided by whether later children land with a check; the price is a pool that may miss the case Jake saw](figures/d2-synthetic-pool.svg)

It comes down to the later children: without a check now, four API changes land unproven.

**What would change my mind:** transcripts arrive with a failure shape the pool lacks (an ask
phrased as a status update, say). Their requests join the pool, and the check is re-run.

The two pools, and what "held out" means for each: [epic, verification pools](../../epics/FIX-3298/DECISIONS.md#verification-pools).

## Decided, not asked

- **The goal lives in `goals/teammates-lab/`**, on the lab's harness, since Teammates packed is the
  surface Jake tests. The closure re-runs it.
- **`tell` refuses `replyRequested` and `wait` by name** (BP-034), naming `createTask` for work and
  `askSession` (after FIX-3300) for a teammate's quick answer. No alias for `sendMessage`.
- **The reply fields stay on the message log**, out of every tool's input: `wakeHeldWait` finds a
  parked wait through them, and FIX-3300's `askSession` reuses that wake. This removes only
  `replyRequested`, the option that set them from a tool, and the reply-owed pass.
- **A teammate that wants to answer a tell tells back.** Nothing waits on it, and nothing is owed.
- **The ask tools' text says one rule:** ask the person only what no teammate or tool can answer.
  The task tools' text says: anything a teammate can do is a task for them.
- **The glossary gains *Tell*:** lets another session know something; wants no reply; never
  delivering work. It retires the `sendMessage` tool name, `replyRequested`, and a message's
  `wait`, in this PR. No entry retires `tell` today.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep `replyRequested` until FIX-3300's ask lands | The chief of staff's prompt keeps sending work by message in the window; the epic locked this order ([D2](../../epics/FIX-3298/DECISIONS.md#d2)) |
| Prompts only, no rename | The epic's rejected smaller goal ([D1](../../epics/FIX-3298/DECISIONS.md#d1)) |
| Keep the goal check to the chief of staff's own cases, unsampled | A fixed list is tuned against by the second run |

## Analysis

2026-12-17 · watermark 2026-12-17 (epic merge) · **Right approach.** Run over the whole set, as a
spec-set member; see the set PR's analysis line.

1. **Reuse:** `tell` reuses the delivery; the check extends the lab's harness. Nothing new.
2. **Prior art:** CrewAI's "delegate work" and "ask question" split, which the epic cites.
3. **Other shapes:** a judge (D1, dropped).
4. **New factors:** the transcripts did not arrive (D2).
5. **Necessity:** it is the epic's driver.
6. **Ergonomics:** one tool name less to misuse.
7. **Concerns:** one module with no caller for one merge. Recorded in the debt.

## Changed in the build

Five things the build found that the spec didn't say, recorded here so none is off-spec silently.

- **The ask tools point at `listDelegates`; they don't list the roster** (D1's "Locks in"). A tool
  description is fixed when the flow is built, and the roster is read per turn, so naming each
  delegate in the text would freeze it at build. The text says "listDelegates says who does what",
  which names a new teammate with no prompt edit, as D1 wanted.
- **A question only the user can answer reaches the Inbox through `suspendForUser`.** The chief of
  staff's prompt now names it for a preference, a decision or a fact only the user holds. Before,
  it answered such a question in chat, which no Inbox lists, so "one Inbox ask" had no tool behind
  it. FIX-3300's `askUser` takes this over.
- **The debt table missed two Shift Manager goals.** `workers-message-each-other` legs 10, 10b and
  10c and `workers-talk-together` scenes *ac* and *ed* call `tell` with `wait: true`. They are red by
  design until FIX-3300 rebuilds them; each goal says so. The blocking half also lost its
  end-to-end tests with the tool option (a call by message, and a question while calling); one
  unit test of its depth stays. FIX-3300 owes them back with `askSession`.
- **The sent line keeps its `wait` and a row its `deadlineAt`.** `SentMessageWait` and the field
  the blocking half sets stay, with no tool writing them, for FIX-3300 to reshape with the module.
- **The goal's control serves `main` itself**, from a built checkout named by
  `GOAL_MAIN_CHECKOUT`, rather than patching today's prompts back in: a patch can't restore the
  removed tool option, so it would not be today's `main`.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member, after the epic merged. The transcripts never
  arrived, so D2.

**Open: none.**
