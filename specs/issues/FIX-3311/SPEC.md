# FIX-3311 · Workgroups: a workstream's members talk on their own message board

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **works with several teammates on one thing** | Every tell between them lands on a pair's board, one per pair, and a task lands in each one's long session | A workstream opens a workgroup for the work. Its members talk on one board, each in a session of its own for it, and their long sessions gain none of it |
| **is a member asked a quick question by another** | Is filed a task, or asked in a pair's board | Is asked with `askSession` into its workgroup session, and answers on the board every member reads ([D1](DECISIONS.md#d1)) |
| **is handed real work inside the workgroup** | A task in its long session | A task whose `target` names the workgroup; it runs in the member's workgroup session |
| **writes the workstream** | Has no way to name who works on it | Opens a workgroup from an act, naming the owner's workers ([D2](DECISIONS.md#d2)) |

## The goal, and how we'll know it's met

**Teammates working on one workstream talk in sessions for that work, on one board they all read,
and none of their long sessions fills up with it.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner, 2026-12-16: teammates' sessions become a mess when several work on one thing ([FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311)) |
| **Smaller, and rejected** | "A pair's board per pair of members." Three members make three histories, and none holds the whole conversation |
| **Bigger, and not this issue's** | More than one conversation with one teammate (FIX-3168). A person posting on a board (FIX-2839). A workgroup with another user's workers |
| **Not done if** | A member's long session gains a workgroup message or turn · a member in its workgroup session can't ask another · a task naming the workgroup is refused or runs elsewhere · an `askSession` answer lands anywhere but the board · a task for a member runs in its long session · the worker sessions view lists a workgroup session |

```mermaid
flowchart LR
  F["packed Teammates · a real model · a fixture workstream"] --> W["its act opens a workgroup · writer · researcher · reviewer"]
  W --> T["writer tells · researcher asks reviewer · writer files reviewer a task"]
  T -->|"three rows on one board · each read from its own side · the task in reviewer's workgroup session · no long session gains a turn"| P["PASS"]
  C["control · the act names no workgroup"] -.-> T
  T -.->|"under the control"| X["must FAIL · three pair boards"]
```

The check reads the board, the message log, the task's session and each long session's history.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-workgroup-talks-on-its-own-board/` · a real model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | One board with three members; writer's tell, researcher's ask (made from its workgroup session) and reviewer's answer are rows on it; each member's next turn there states a drawn fact another posted; the task runs in reviewer's workgroup session; no long session gains a message or turn; the worker sessions view lists none of the three |
| **Input** | Three facts drawn per run, one in each worker's folder. Two members, or four, must pass too |
| **Anti-game** | Assert on the log's rows, the board record and the session histories, never on a tool's return |
| **Control that must fail** | `GOAL_CONTROL=no-workgroup`: FAILS *one board with three members* (three pair boards instead) |

## What changes

```mermaid
flowchart LR
  A["a workstream's act"] -->|"open a workgroup · members"| B["an N-member message board · FIX-3318"]
  B --> S["each member's workgroup session · messageBoardId"]
  M["tell · askSession into"] --> B
  K["a task · target names the workgroup"] -->|"resolved at filing"| S
```

A workgroup is FIX-3318's board with N members; this issue says who is in it and how work reaches it.
Two existing rules change for it. A turn in a board session may not put a question today, since
it is taken to be answering one; in a workgroup session only a turn answering a waited question is
held to that, so members can ask each other and no wait ever chains. And Workforce's `target`,
which FIX-3310 leaves refused, gets a workgroup meaning: with the assignee, the filing resolves the
member's workgroup session, server-side, as it once resolved a workstream's.

```diff
+ import { openWorkgroup } from "@flow-state-dev/workforce";
+
+ // in an act block's sequencer
+ .step(openWorkgroup({ members: ["writer", "researcher", "reviewer"] }))
+ // → a board with those three; inside it, a member's tell to another goes there
+ .step(fileTask({ assignee: "writer", target: workgroup, … }))   // the work starts as a task
+ // → the filing resolves writer's workgroup session, server-side, onto the row
```

**Docs:** a section, *Workgroups*, on the Workstreams page, at release. The glossary coins
**Workgroup** in this PR.

## What stays as it is

- **FIX-3318's message boards**, their sessions and window; a pair's board for two teammates who
  aren't in a workgroup.
- **FIX-3300's `askSession` and `into`**, apart from the one narrowing above; an answering turn still asks no one.
- **Orchestration's `target` and `targetSessionId`**, and delivery to `targetSessionId`.
- **One long session per teammate** (FIX-3168 owns more).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| FIX-3318's message boards, N members, `messageBoardId` on `WorkerSessionCriteria` | **Builds on.** A workgroup is one |
| FIX-3300's `askSession({ into })`, and its rule that a board-session turn asks no one (`message-tool.ts`, `session-question.ts`) | **Builds on**, and **narrows** the rule to a turn answering a waited question |
| Task `target` / `targetSessionId` (orchestration), and Workforce's filing resolver for it (`conversation-board/board.ts`), refused after FIX-3310 | **Reuses** the fields; **extends** the resolver with a workgroup |
| FIX-3309's workstream session | **Builds on.** The board's id comes from it ([D2](DECISIONS.md#d2)) |
| FIX-2941 (sessions reach each other within one owner) | **Builds on.** Members are one user's workers |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| `openWorkgroup`, a block | A pair's board; FIX-3168's conversations | **Composes** FIX-3318's board creation with a member list |
| The *Workgroup* noun | Message board alone | **New name**, for a board a workstream opens |
| A workgroup meaning for `target` | A field of its own; `session: "ongoing"` | **Extends** the filing resolver FIX-3310 empties; the row keeps its server-written `targetSessionId` |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One block, one name, one resolver case, and one narrowed rule |
| **Leaves** | A workgroup with another user's workers; a person on the board |

**Net: flat.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one board per workstream's
members, no long session filled. If wrong: workgroups that hold the talk but not the work.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: a noun that is only a
board with a list.

1. **[D1](DECISIONS.md#d1) · Between members, `askSession` into the member's workgroup session is
   right; long work is still a task.** If wrong: answers that should have been tracked work. The
   one to weigh: it answers the issue's open question.
2. **[D2](DECISIONS.md#d2) · A workstream opens it, naming the owner's workers, fixed at open; one
   per workstream.** If wrong: a new member means a new workgroup.

**Open: none.**

Feature · `workforce` · small · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · blocked by FIX-3309 (FIX-3318 and FIX-3300 are done)
