# FIX-3159 · Agent-to-agent messages: catch loops instead of stopping at 6

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **watches a lead work with its delegate in Teammates** | The 7th message is refused. A red *Not sent to Pull Request Manager:* box shows the whole message and a `budget: …` footer written for the model, and the agent repeats the notice in prose | Real work keeps going. Every 6 messages a cheap check reads the last 6; while they make progress the agents carry on, up to the backstop |
| **has two agents trading "thanks" / "got it"** | Stopped at 6 | Paused at the next check. One muted line: *Paused: agents were going in circles, so reply to continue*. The blocked message sits behind a disclosure |
| **types a line after a pause** | Starts a fresh budget | Same: a user's line starts a new chain, so the agents go on |
| **runs an app whose cheap model is down or unset** | Stopped at 6 | The check counts as failed and the send goes. The backstop (default 60) still stops the chain |
| **debugs why a chain paused** | Reads the refusal text | Reads each check's verdict and one-line reason on the chain's row and in the log |

## The goal, and how we'll know it's met

**An agent-to-agent exchange that keeps making progress runs past 6 messages without a person,
one that circles is paused at the next 6-message check, and the pause reads as one quiet line
the agent doesn't repeat.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, 2026-12-09, on the issue: "Six agent-to-agent messages is far too low for runs that should keep going on their own." The guard exists to stop loops ([FIX-1989 D2](../FIX-1989/DECISIONS.md#d2--every-message-wakes-its-recipient-a-chain-of-messages-stops-after-6-with-no-person-in-between-and-a-turn-sends-at-most-3)); counting is a blunt way to do it |
| **Smaller, and rejected** | Raise the budget to 60 and restyle the box. Loops then burn 60 messages before anyone sees them |
| **Not done if** | A progressing chain still stops at 7 · a circling chain runs past its next check · a failed check refuses the send · the model reads the pause from a red box and restates it · the user sees the `budget: …` text · the check reads the messages as instructions |

```mermaid
flowchart LR
  S["tool send · chain holds n ≥ 6"] --> J{"latest full window unchecked?"}
  J -->|yes| C["loop check · last 6 messages · intent/utility"]
  C -->|progress| G["send goes"]
  C -->|failed · timed out| G
  C -->|no progress| P["chain paused · one quiet line"]
  J -->|"checked: progress"| G
  G --> B{"past messages.budget (60)?"}
  B -->|yes| P
  U["user's line"] -->|"new chain"| S
```

Read left to right: one check per 6 messages, a failure lets the send through, and the backstop
stops the chain whatever the check said.

| How we verify | |
|---|---|
| **Goal check** | `packages/workforce` tests over the real send tool, with the check's model scripted by block name (`message-loop-check`), as the interest screen's tests script `subscription-interest` |
| **Signal** | (a) *progress*: 13 sends in one chain, each with new text, the check scripted "progress": all 13 rows land, the check ran twice (before sends 7 and 13). (b) *circling*: check scripted "no progress": send 7 is refused `paused`, its sent line carries `paused: "no_progress"`, send 8 is refused without a second check. (b2) a publish takes place 6, then a tool send runs the check before it goes. (b3) the 7th send is a `wait: true` send: the check runs before it pays. (c) *failed*: the check throws: send 7 goes. (d) *backstop*: `budget: 8`, check "progress": send 9 refused `budget`, line `paused: "limit"`. (e) a user's line after (b): the next send goes. (f) the check's prompt holds the six texts inside a fence with `<`/`>` stripped. (g) the renderer: a paused line shows one muted row, the text only once the fold opens, no reason text |
| **Anti-game** | Reads the message log rows and the chain row, never the tool's return alone |
| **Control that must fail** | Signal (a) on `main` (`b317637e4`): send 7 is refused `budget`. Signal (g) against today's `SentLine`: the red label and the `data-part="reason"` footer are present |

Screenshots: before and after of a paused line, from `pnpm --filter @flow-state-dev/teammates screenshots`.

## What changes

- **The window check, on the send tool's path.** Before the tool's send (plain or `wait: true`),
  a step composed into the tool reads the chain row; when the chain holds at least one full
  window (`every` messages, then `2 × every`…) and the latest
  full window has no verdict, a generator on the check model reads the window's six messages and answers
  `{ progress, reason }`; then the send pays its place as today. The verdict is written on the
  chain row (`checks`), and a "no progress" writes `paused` there, so every later send in the
  chain is refused `paused` without asking again. A failed call writes `checks` with
  `failed` and the send goes.
- **The backstop.** `messages.budget` keeps its meaning, the most messages in a chain, with its
  default raised from 6 to 60 ([D1](DECISIONS.md#d1)).
- **The config.** `messages.check: { every?: number; model?: string }`, default 6 and
  `intent/utility` (the app's cheap model, as `consult` uses). Same validation as the others.
- **Publish.** `publish` keeps paying its place through `payPlace`, which refuses a paused
  chain; it never runs the check.
- **The refusal, split.** The model reads `paused: <why>. Nothing was sent. The user sees a
  notice of this pause; don't repeat it. End your turn.` The sent line carries
  `paused: "no_progress" | "limit"` for the screen, beside `refused`.
- **The line.** `SentLine` draws a paused send as one muted row, *Paused: agents were going in
  circles, so reply to continue* (or *…reached the 60-message limit…*), with the blocked text
  behind `FoldTrigger`, on the compact row FIX-3164 builds. The implementation PR stacks on
  FIX-3164's.

**Docs:** `apps/docs/docs/reference/worker-messaging.md` → "budget" and "When a message is
refused" (update: the window check, `messages.check`, the backstop default, the `paused` code),
written at release from this change's changeset; package README of `@flow-state-dev/workforce`
(update the `messages` options). Glossary: a *Loop check* entry beside *Message budget*.

## What stays as it is

- A user's line starts a new chain; delegate and open-task sessions start none (`hop.ts`).
- `perTurn` (3) and every other refusal.
- Exempt sends (owed replies, midway questions, service messages) pay no place and are never checked.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `payPlace` and the chain row (`message-log.ts`, `send-message.ts`) | **Builds on.** The row gains `checks` and `paused`; the guarded write is unchanged |
| The interest screen (`subscriptions/interest.ts`) | **Builds on its rule**: outside text quoted as data, a failed call decided by the caller. Not its block: it answers a probability and no reason |
| The lead fit check as a tool step (`projects/workstream-writes.ts`, `tapIf`) | **Builds on**: a model step composed into a tool, not called from a handler (BP-011) |
| `intent/utility` (`consult.ts`, core utilities) | **Reuses** as the default model |
| FIX-1989 D2, the stop at 6 | **Amended in part**: the loop guard is the check; the count becomes the backstop |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The loop check generator | The `evaluator` block, as interest uses it | A generator with a two-field output, since the reason is logged |
| `messages.check` | A second limits module | One more key on `MessageLimits` |
| `paused` on the sent line | Parsing the code out of `refused` | A field the server writes, so the screen never parses model text |

| The debt | |
|---|---|
| **Removes** | The stop at 6, and the red refusal box for a paused send |
| **Adds** | One model call per 6 agent messages. A model step composed into the send tool (the implementer picks the shape, e.g. a thin sequencer around today's handler) |
| **Leaves** | `budget` names both the cap and what's left on a received message (FIX-2353, unchanged). A window a publish completes is checked at the next tool send, not at the publish |

**Net: flat.** One check replaces a count; the count stays as the backstop.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** progress runs past 6, circling pauses at the next
check, one quiet line. If wrong: either loops run longer than 6, or real work still stops.

**[The debt](#whats-already-here-and-the-debt), flat.** If wrong: a model call nobody needed every 6 messages.

**[D1](DECISIONS.md#d1) · Keep a hard backstop, default 60.** If wrong: a chain the check keeps
calling "progress" stops at 60 and needs one user line, or (with none) a check that is always
wrong never stops.

**Open: none.**

Feature · `@flow-state-dev/workforce`, `@flow-state-dev/ui` · medium · stacks on FIX-3164
