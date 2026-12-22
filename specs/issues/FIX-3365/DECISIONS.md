# FIX-3365 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart LR
  I["FIX-3365 · plugin buttons under a reply"] --> D1["D1 · a component, told which reply it is on"]
  I --> D2["D2 · shows and hides like Copy"]
  D1 -.->|"same words on every reply"| X1["a fixed label and a sheet"]
  D2 -.->|"buttons collect down a long conversation"| X2["a button may stay visible"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A plugin puts a component under each reply, told which reply it is on

| | |
|---|---|
| **Instead of** | A label and a sheet key in the kit, which Teammates draws as a button |
| **Because** | The first user needs *Start thread* on one reply and *Open thread* on another, from its own records. Only plugin code can read those. A click also has to save a record before it opens a sheet |
| **Locks in** | The slot `replyButtons`, keyed, `{ title?, entry }`, and its props, exported as `TeammatesReplyButtonProps`: `workerId`, `sessionId`, `replyId`, `text`, `openSheet`, `ReplyButton` (which takes `onClick`, `disabled?` and its words). Plugins keep `replyId` in their own data, so it must keep meaning the same reply for as long as the conversation exists |

![D1: chosen, a component told which reply it is on; instead of, a label and a sheet drawn by Teammates. Decided by a label that follows the plugin's data. Price: plugin code under each reply](figures/d1-component.svg)

It comes down to the label: a fixed one reads the same on every reply.

<a name="d2"></a>
## D2 · Plugin buttons show and hide like Copy

| | |
|---|---|
| **Instead of** | Letting a button stay visible once it has something to show, such as *Open thread* |
| **Because** | A long conversation reads as plain text today. Buttons that stay add up with every thread and every plugin. **The cost:** a closed thread leaves the Threads tab, so pointing at its reply may be the only way back to it |
| **Locks in** | On hover or keyboard focus, and always on a touch screen. Teammates hands the plugin `ReplyButton`, which has Copy's look, so a plugin supplies words and a click. Staying visible can be added later without breaking a plugin |

![D2: chosen, like Copy on hover or focus; instead of, a button may stay visible. Decided by how a long conversation reads. Price: you must point at a reply to see it has a thread](figures/d2-like-copy.svg)

It comes down to a long conversation: buttons that stay collect down the page.

**What would change my mind:** you want to spot threaded replies while scrolling, or expect to
go back to closed threads often. Then a button may ask to stay visible, one more prop on
`ReplyButton`. The Threads plugin can also list closed threads, with no change here.

## Decided, not asked

- **Nothing in the slot is for Threads.** A button is told where it is (`workerId`, `sessionId`,
  `replyId`), what the reply says (`text`), and given two things to use (`openSheet`,
  `ReplyButton`). The decision log example could add *Log decision*, which reads *Open decision*
  once logged, with the same six props. Words, records and what a click does stay in the plugin.
- **"A reply" is one assistant message, as it is for Copy.** An answer split by tool calls has
  Copy, and plugin buttons, under each part. `replyId` is that message's item id.
- **Buttons appear once that message stops being written**, even if the teammate's turn goes on.
  A stopped or failed message with text gets them, as it gets Copy. The implementer settles a
  message that was interrupted and will continue. `text` is what Copy copies.
- **The slot is read once per conversation**, not once per reply. Many buttons that read the same
  view share one read (`useView`), so a plugin should read one list, not one record per reply.
- **`openSheet` opens; it never closes.** An open sheet covers the reply.
- **A button that didn't load, or throws while drawing, draws nothing** and is reported once on
  the console. The usual in-place error would repeat under every reply. The reply and Copy stay.
- **Order is install order.** A component can return nothing for a teammate it isn't for.
- **A plugin sees the reply's text.** That is no new access: plugin UI already runs in the page.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Let a plugin replace the reply's line through `item-renderers` | It would own the whole reply to add one button, and two plugins could not both do it |
| A menu (⋯) under each reply that plugins add to | One more click for one button. Worth another look when several plugins fill the slot |
| Each plugin draws its own `<button>` | Looks drift from Copy, and each plugin copies the hover, focus and touch rules |
| Pass the whole message item | Ties plugins to its inner shape |

## Settled

By the [POC](poc/reply-buttons/README.md), in the real host and Chromium. **CONFIRMED:**

- `replyId` is the same after a reload and a server restart.
- A label can follow the plugin's own data, on one reply only.
- `openSheet` works from a reply, with no change to sheets.
- With the plugin removed, replies have only Copy.
- `listSlots` returns the new slot, with its shape, from one added line in the kit.

## Analysis

2026-12-22 · watermark 2026-12-22, when the issue was filed · **Right approach, with changes.**

- **Reuse** ([Adds](SPEC.md#whats-already-here-and-the-debt)): extends UI slots, the panel tab's props and Copy. `usePluginFills` was not needed;
  `useUiSlot` is enough. *Folded.*
- **Prior art:** [Mattermost](https://docs.mattermost.com/developers/integrate/reference/webapp)
  lets a plugin put a component in a message's hover menu, which is D1. [assistant-ui](https://www.assistant-ui.com/docs/primitives/action-bar.md)
  makes hiding a choice, so D2 is a real product call.
- **Other shapes:** a fixed label with a filter is the strongest. It can't save a record first.
- **What is new:** FIX-3371 keeps *Open thread* on closed threads, which its tab doesn't list.
  *Folded into D2's cost.*
- **Should it exist:** yes. Nothing smaller meets FIX-3371.
- **Ergonomics:** `ReplyButton`'s own props were not pinned. *Folded into D1.*
- **Concerns:** a button that throws would have drawn an error under every reply. *Folded.*

A separate check of the goal, blind to the design, added the *fixed label* control and the
signals that *Open* follows the plugin's records and never starts a second thread. *Folded.*

## Notes for the implementer

- The POC proves `replyId` across a reload and a restart. Check it across a retry, a continued
  reply and a summarized history before the docs promise it.
- The POC did not try a button that throws, two plugins at once, or a reply split by tool calls.
- The example has no path for a failed `start`. Give plugin authors one that does.
- `kit.mts` is at the 50 lines FIX-3319 allows it. This adds one.

## Notes from review

For the implementer to weigh. None changes the approach.

- "One list read at plugin/conversation root, per-reply UI only selects by `replyId`."
  ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6758#discussion_r5025307448), [again](https://github.com/fixpoint-labs/flow-state-dev/pull/6758#discussion_r5025307466)) Each button is mounted on its own, so a
  plugin has no root here. `useView` with the same input is what shares the read. Don't copy the
  POC's polling into the goal's plugin.
- "Prefer `useUiSlot(TEAMMATES_KIT, "replyButtons")` in the provider." ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6758#discussion_r5025307458))
  The patch is illustrative.
- "A local `QuietUiFill` … avoids widening the framework API." ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6758#discussion_r5025307462)) *Taken:*
  the boundary is Teammates' own. It must cover a load error and a throw, and log each once.
- "A single action row … wrapping `CopyReply` + plugin fills." ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6758#discussion_r5025307473))

## How it got here

- **Draft** — framed as "a button that knows its reply", built on the UI slots and on FIX-3319's
  panel-tab props; a POC in the real app settled the reply id before the draft.
- **Analysis, before review** — D2 states its cost for closed threads, a broken button draws
  nothing, and the goal check gained a second control.

**Open: none.**
