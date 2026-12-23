# FIX-3365 · Plugins add buttons under a reply, beside Copy

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin** | Can add sidebars, sheets, panel tabs and cards. Nothing on a teammate's reply | Can add buttons under every reply, beside Copy. Each knows its reply, conversation and teammate |
| **uses a plugin such as Threads** | (no such thing) | Points at a reply and sees *Start thread*. Once that reply has a thread, open or closed, its button reads *Open thread* |
| **reads a reply as it is written** | Sees Copy on hover | The same. Plugin buttons join when that message stops being written |
| **has a plugin whose button fails to load, or breaks** | (no such thing) | Sees replies and Copy as today, without that button. The failure is on the console, once |
| **has no plugin that adds a button** | Sees Copy | The same |

## The goal, and how we'll know it's met

**A plugin puts its own buttons under a teammate's reply, beside Copy, and each one acts on
that reply and says what is true of that reply.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, 2026-12-22: *Start thread* beside Copy opens a breakout about that reply, and reads *Open thread* once one exists ([FIX-3365](https://linear.app/fixpoint-labs/issue/FIX-3365)). [FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371) needs it with no Threads code in Teammates |
| **Smaller, and rejected** | "A plugin adds a button with a fixed label." The button could not say *Open thread* on the one reply that has a thread |
| **Bigger, and not this issue's** | What a thread is and where it is drawn (FIX-3371), a talk-only session (FIX-3370), switching sessions (FIX-3168) |
| **Not done if** | A button acts on another reply · *Open* starts a second thread · the label is right only in the browser that clicked · Teammates' code names a plugin · Plugin Manager's slot list lacks the slot |

```mermaid
flowchart LR
  I["Teammates' host · scripted model · a plugin with a reply button"] --> A["replies from two teammates · click the button on the second · restart, new browser"]
  A --> R["what headless Chromium draws under each reply, and in the sheet"]
  R -->|"only that reply reads Open · its sheet quotes it"| P["PASS"]
  C["controls · newest reply · fixed label"] -.-> A
  R -.->|"under a control"| F["must FAIL · wrong reply, or wrong label"]
```

The check reads what the page draws under each reply, so a button that only works on the newest
one fails.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-button-under-a-reply/` · model n/a (scripted) · run by the implementer at completion, in headless Chromium · verdict in the implementation PR |
| **Signal** | `a:beside-copy` each finished reply has Copy, then *Start* · `a:waits` while the model pauses mid-reply there is no plugin button · `a:right-reply` clicking *Start* on the second reply opens a sheet that quotes it and names its teammate and conversation · `a:label` then only that reply reads *Open*, also after a later reply arrives · `a:from-record` a record the plugin makes for the first reply, with no click, turns that one to *Open* · `a:opens-existing` *Open* shows the first record, and no second one · `b:kept` the same after a server restart, in a new browser profile · `c:none` with the plugin removed, each reply has only Copy · `c:listed` `listPluginSlots` returns `teammates.replyButtons` |
| **Input** | Teammates' own host on a fresh store, pages built once before the fixture plugin exists. Two teammates, and one reply of the second has the same text as the clicked one. Any other text or label must pass |
| **Anti-game** | Hollow passes: a label kept in the browser, or a match by position or text. Asserts on the drawn page and the slot tool's answer, never on props or the plugin's records |
| **Controls that must fail** | `GOAL_CONTROL=newest-reply` (every button is told the newest reply) must fail `a:right-reply`. `GOAL_CONTROL=fixed-label` (the label ignores the plugin's records) must fail `a:label` |

## What changes

![One reply, three times: Copy alone today and with no plugin; Copy and Start thread with a Threads plugin; Copy and Open thread once that reply has a thread](figures/reply.svg)

Only the row under the reply changes. The plugin chooses its button's words.

**What a plugin writes:**

```diff
  contributes: () => ({
+   [TEAMMATES_KIT.slots.replyButtons]: {
+     thread: { title: "Thread", entry: uiEntry("thread-button.tsx") },
+   },
    [TEAMMATES_KIT.slots.sheets]: {
      "threads/thread": { title: "Thread", entry: uiEntry("thread-sheet.tsx") },
    },
  }),
```

```diff
+ // ui/thread-button.tsx
+ export default function ThreadButton({ workerId, sessionId, replyId, text, openSheet, ReplyButton }) {
+   const { threads, start } = useThreads();
+   if (threads === undefined) return null;
+   const open = () => openSheet("threads/thread", replyId);
+   return threads.some((t) => t.replyId === replyId)
+     ? <ReplyButton onClick={open}>Open thread</ReplyButton>
+     : <ReplyButton onClick={() => start({ replyId, workerId, sessionId, text }).then(open)}>Start thread</ReplyButton>;
+ }
```

A plugin that wants two buttons returns two. `listPluginSlots` shows the slot with no extra
work, and Plugin Builder's `plugin-kit` and `plugin-ui` skills each gain a row.

It runs today as a [POC](poc/reply-buttons/README.md) in the real app:

![A reply in Teammates with Copy and Open thread under it](assets/open-thread.png)

The POC after a server restart, with the pointer on the second reply. The build lines the two up.

**Docs:** none in this PR. The changeset says a plugin can add buttons under a reply, and what
each is told.

## What stays as it is

- Copy, and when it shows. It stays first.
- Popups, task runs, your own messages, and messages between teammates. None has Copy, so none
  gets plugin buttons.
- A plugin never changes or replaces the reply itself.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| UI slots (`app-ui-slots` · `uiSlotValue`, `UiFill`) | **Builds on.** One more keyed slot, built, listed and drawn as the others are |
| `useUiSlot`, which the sheet popup reads its slot with | **Builds on**, once per conversation |
| `MessageLine` and `CopyReply` | **Extends.** Copy and the plugin buttons share one row and one look |
| The `sheets` slot, and `openSheet(key, item?)` on a panel tab | **Builds on.** The same call |
| [FIX-3319 D2](../FIX-3319/DECISIONS.md#d2): what a panel tab is told | **Keeps.** The same names, plus the reply |
| `item-renderers.renderers`: a plugin's card for its own data | **Leaves alone.** |
| Another way for a plugin to act on a reply | **None.** Searched `reply`, `CopyReply`, `slot`, `actions` across `packages/teammates`, `packages/app` and `packages/ui` |
| [PR #6581](https://github.com/fixpoint-labs/flow-state-dev/pull/6581), open | **Leaves alone.** Its `taskReview` slot edits the same list in `kit.mts`: a small merge conflict |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `replyButtons` slot | `app-ui-slots` · `item-renderers.renderers`, `panelTabs` | A renderer can't touch Teammates' own lines. A panel tab is told no reply. Composed from the same slot value |
| The props a reply button gets | `TeammatesPanelTabProps` | The same names, plus `replyId`, `text` and `ReplyButton` |
| `ReplyButton` | `CopyReply`'s own markup | Extracted from Copy, which then uses it too |
| A quiet error boundary, in Teammates | `UiFill`'s error block | That alert would repeat under every reply. Only Teammates draws one fill many times, so `@flow-state-dev/app` stays as it is |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | Six props plugins will rely on. Permanent by design |
| **Leaves** | Composer chips, pages and content tabs for plugins, in [FIX-3278](https://linear.app/fixpoint-labs/issue/FIX-3278) |

**Net: up, a little.** One slot, its props and one small boundary, all in Teammates. No framework
package changes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** buttons that know their
reply. If wrong: Threads needs its own code inside Teammates.

**[The debt](#whats-already-here-and-the-debt), net up a little:** one slot, six props. If
wrong: names we have to keep for plugins.

1. **[D1](DECISIONS.md#d1) · A plugin puts a component under each reply, not a fixed label.**
   If wrong: plugin code runs under every reply for buttons that never change.
2. **[D2](DECISIONS.md#d2) · Plugin buttons show and hide like Copy.** If wrong: people
   lose track of replies that have a thread, most of all closed ones.

**Open: none.** Number 2 is the one to weigh.

Feature · `teammates` · small · no epic · blocks [FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371)
