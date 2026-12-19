# FIX-3299 · Tell, task, ask: workers file a task when a teammate can do it

**Spec** · [Decisions](DECISIONS.md)

## Three people, before and after

| Someone who… | Today | After |
|---|---|---|
| **asks the chief of staff for a fact a teammate can find** | The chief of staff messages researcher with `replyRequested`. The exchange lands in researcher's long session, and the reply comes back into yours | The chief of staff files a task on researcher. Its result comes back when the task ends. You are asked nothing, and no message carries the work |
| **asks for something only they can decide** | Sometimes asked, sometimes guessed, sometimes routed to a teammate | Asked once, in the Inbox, as today |
| **writes a worker's prompt, or lets a teammate know something** | Picks among a message that may want a reply, one that waits, and a task | Three verbs: `tell` wants no reply, a task is work, an ask waits. A tell passing `replyRequested` or `wait` is refused by name |

The behaviour half of the [epic](../../epics/FIX-3298/SPEC.md): it ships first, and every later
child keeps its check green.

## The goal, and how we'll know it's met

**In Teammates, on a real model, a request a teammate can do becomes one task on that teammate,
never an ask to the person and never a message; a request only the person can answer is one ask.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, 2026-12-16: "too many cases in plugin testing where we have modeled asks instead of tasks". The epic's leg a |
| **Smaller, and rejected** | "The tool text says to file a task." `sendMessage`'s text already says it, and the chief of staff's own prompt (line 37) overrides it. Text with no check passes review and changes nothing |
| **Bigger, and not this issue's** | `askUser`, and a quick fact as an `askSession` onto the pair's message board: [FIX-3300](../FIX-3300/SPEC.md). Until it lands, a quick fact is a task |
| **Not done if** | The check passes on a request a prompt was tuned on · it passes on a mocked model · a `tell` can still carry `replyRequested` or `wait` · a request only the person can answer stops reaching the Inbox |

```mermaid
flowchart LR
  I["a request drawn per run · synthetic pool, held out"] --> T["packed Teammates · real model · one long session"]
  T --> B["the board, the Inbox and the message log"]
  B -->|"one task on the right teammate · no ask · no tell carries it"| P["PASS"]
  C["control · today's main"] -.-> T
  B -.->|"under the control"| F["must FAIL · a message carries the work"]
```

The check reads the board, the Inbox and the message log as the person sees them, never a prompt or
a tool's text.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/files-work-a-teammate-can-do/` · a real model · the implementer runs it at completion · the verdict lands in the implementation PR |
| **Signal** | For each teammate request: exactly one task, assigned to the teammate whose description fits, and zero asks to the person and zero tells for it. A quick fact a teammate already holds is one task here; FIX-3300's PR changes that row to one `askSession` and no task, and work (copy, a lookup) stays one task. For each person-only request: exactly one Inbox ask, and no task. Every request in the run, on two runs |
| **Input** | **Synthetic**: the owner's transcripts were asked for and did not arrive ([D2](DECISIONS.md#d2)). Twenty-four requests from the prompt's own cases (a fact the teammate holds, a lookup, copy, a preference only the person holds), labelled by kind, eight drawn per run, facts drawn per run, none in any prompt |
| **Anti-game** | Assert on the board, the Inbox and the message log; never on a prompt or a tool's text |
| **Control that must fail** | Today's `main`: the chief of staff messages researcher for the fact, so *no tell carries it* FAILS. The PR shows that FAIL before the PASS |

## What changes

![Four rows: a quick fact by message becomes a task; sendMessage becomes tell, with no reply; the reply-owed pass goes; the tool text names three verbs](figures/what-changes.svg)

Each row is one way work rode a message today, and the one way it goes after.

**The tool, as a model calls it:**

```diff
- sendMessage({ to: "researcher", text: "What's the launch date?", replyRequested: true })
+ createTask({ assignee: "teammates.researcher", title: "Find the launch date", goal: "…" })
- sendMessage({ to: "writer", text: "FYI the launch moved to May" })
+ tell({ to: "writer", text: "FYI the launch moved to May" })
```

**Docs:** the changeset names `tell` and the three verbs; the messages page and the workers
guide change at release. FIX-3300's changeset carries the shared story.

## What stays as it is

- **A message's delivery**, log, retries and landing. FIX-3318 moves the landing between workers.
- **The person's ask tools**: only their text changes. FIX-3300 replaces them.
- **`wait-for-reply.ts`'s blocking half**, which FIX-3300 reshapes, and the message-log fields its
  wake reads (`inReplyTo`, `answeredBy`, `deadlineAt`, `waitEndedAt`, `fromSession`, `waitGate`).
  Only the model-facing request goes here; FIX-3300 owns the fields from then on.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `sendMessage` and `messages/send-message.ts` | **Renamed** to `tell`; the delivery is reused as is |
| `replyRequested`, the reply-owed pass (`owed-replies.ts`, `payReplyDebts`) | **Removes.** Nine package source files read it (`b28460e0`) |
| `sendMessage({ wait })` | **Removes** the option. Its module stays for FIX-3300 |
| The Teammates prompts (chief of staff lines 25 and 37; researcher; writer) | **Rewritten:** a fact or copy is a task; tell is for news |
| `goals/teammates-lab/a-worker-talks-to-another-while-you-talk` | **Rewritten.** Step 3 proves a reply by message, the behaviour this removes |
| `goals/shift-manager/workers-message-each-other` legs 10 to 10c, `workers-talk-together` scenes *ac* and *ed* | **Red until FIX-3300**: they call `tell` with `wait` ([changed in the build](DECISIONS.md#changed-in-the-build)) |
| FIX-2239, FIX-2318: a blocking reply by message | **Superseded in part**: the message half here, the blocking half in FIX-3300 |
| FIX-2310: an owed reply is answered "no answer" | **Superseded.** Nothing owes a reply |
| Anything that routes work by kind | **None**: searched `delegate`, `route` in `workforce/src`; the model routes from `listDelegates` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `tell` | `sendMessage` | **Reuses** its delivery under one name, less two options |
| The goal check | `a-worker-talks-to-another-while-you-talk` and the lab's harness | **Extends** the lab's harness (`lab.mts`, `screen.mts`) |

| The debt | |
|---|---|
| **Removes** | `replyRequested`, a message's `wait`, the reply-owed pass; the `sendMessage` name |
| **Adds** | `wait-for-reply.ts` with no caller, until FIX-3300, which this blocks, lands |
| **Leaves** | FIX-3259's demo shows a quick ask by message. Whichever of the two merges second moves it to a task (epic seam) |

**Net: down.** Two options, a pass and a message kind go; one tool is renamed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a teammate's work as one task, on a
real model, in Teammates. If wrong: prompts that read right while the board still fills with asks.

**[The debt](#whats-already-here-and-the-debt), net down:** the reply request and its pass go.
If wrong: a quick fact costs a task session until FIX-3300 lands.

1. **[D1](DECISIONS.md#d1) · An ask for work is refused by the tool list and the text, never by a
   judge of its content.** If wrong: a model still asks the person for a teammate's work now and
   then, and only the goal check sees it.
2. **[D2](DECISIONS.md#d2) · The goal check runs on a synthetic held-out pool, now.** If wrong: the
   pool misses the failure Jake saw, and the check passes on the wrong cases.

**Open: none.** D2 is the one to weigh.

Improvement · `workforce`, `teammates` · small · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
