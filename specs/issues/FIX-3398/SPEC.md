# FIX-3398 · What a plugin's screen shows, it can open

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **sees a teammate in a plugin's sheet** | Closes the sheet, then finds that teammate in the list | Presses the teammate. Their conversation opens and the sheet closes |
| **sees a task in a plugin's sheet** | Closes the sheet and looks for the task in the panel of whoever filed it | Presses the task. It opens where the sheet was |
| **goes from a list to one item** | A sheet can't open another sheet, so the plugin draws both in one | The item's sheet takes the list's place |
| **presses a teammate who was removed** | (no such thing) | Nothing changes. The sheet stays |
| **opens a task that no longer exists** | (no such thing) | The popup says it isn't there any more |
| **writes a plugin** | Gets a call that opens a sheet, in a panel tab or under a reply only | Gets the same three calls in all three places: open a teammate, a task or a sheet |

## The goal, and how we'll know it's met

**A person presses a teammate, a task or an item in a plugin's sheet and lands on it, the way
they do from Teammates' own lists.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake asked for 16 plugins on 2026-12-22, and for a spec when several need one feature ([FIX-3398](https://linear.app/fixpoint-labs/issue/FIX-3398)). By my estimate, about 12 of them draw teammates or tasks: an office, a war room, a timeline, a budget, an evidence board. In each, the thing you see is a dead end |
| **Smaller, and rejected** | "A sheet can open a teammate." Most of these plugins list tasks too, and a list that can't open its own item is the same dead end |
| **Bigger, and not this issue's** | Pages for plugins ([FIX-3278](https://linear.app/fixpoint-labs/issue/FIX-3278)) · what a sidebar may open ([FIX-3345](https://linear.app/fixpoint-labs/issue/FIX-3345)) · Back into a sheet ([FIX-3275](https://linear.app/fixpoint-labs/issue/FIX-3275)) |
| **Not done if** | The sheet still covers the conversation it opened · a task opens only when its own conversation is open · a removed teammate leaves an empty page · Plugin Builder doesn't know about the calls |

```mermaid
flowchart LR
  I["Teammates' host · scripted model · a plugin sheet of teammates and tasks"] --> A["press a task, an item, a removed teammate, a teammate"]
  A --> R["what headless Chromium shows"]
  R -->|"each press lands on what the row names"| P["PASS"]
  C["controls · first teammate · open conversation"] -.-> A
  R -.->|"under a control"| F["must FAIL · wrong teammate, or no task"]
```

The check reads the page after each press, so a call that opens an empty popup fails.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-screen-opens-links/` · model n/a (scripted) · run by the implementer at completion, in headless Chromium · verdict in the implementation PR |
| **Signal** | `a:task` the task opens with its result, over a conversation that didn't file it · `a:sheet` the second sheet opens on its item, in the first one's place · `a:gone` a removed teammate's row changes nothing and logs no error · `a:teammate` that teammate's conversation is open, with no sheet over it |
| **Input** | Teammates' own host on a fresh store, pages built once knowing no plugin. One teammate files a task on a second, and a third one's conversation is open. Any other teammate, task or item must pass |
| **Anti-game** | Hollow passes: the right thing was already open, or an empty popup. Reads the task's result and whose conversation it is, never a prop or the address |
| **Controls that must fail** | `GOAL_CONTROL=first-teammate` (every row opens the first teammate) must fail `a:teammate`. `GOAL_CONTROL=open-conversation` (a task is looked for in the open conversation) must fail `a:task` |

## What changes

```mermaid
flowchart LR
  subgraph after["After"]
    S2["a plugin's sheet"] & P2["its panel tab"] & R2["its button under a reply"] --> T2["a teammate"] & K2["a task"] & H2["a sheet"]
  end
  subgraph today["Today"]
    S1["a plugin's sheet"]
    P1["its panel tab"] & R1["its button under a reply"] --> H1["a sheet"]
  end
```

A sheet has no way out today. After, all three screens lead to the same three things.

**What a plugin writes:**

```diff
- export default function OfficeSheet() {
+ export default function OfficeSheet({ openTeammate, openTask, openSheet }) {
    const { desks } = useOffice();
    return desks.map((desk) => (
      <Desk key={desk.workerId}>
-       <span>{desk.name}</span>
-       <span>{desk.task.title}</span>
+       <button onClick={() => openTeammate(desk.workerId)}>{desk.name}</button>
+       <button onClick={() => openTask({ sessionId: desk.task.ownerSessionId, taskId: desk.task.id })}>{desk.task.title}</button>
      </Desk>
    ));
  }
```

The ids are the ones Teammates' own live views already give a plugin. Plugin Builder's
`plugin-ui` and `plugin-kit` skills say what each call does.

**Docs:** none in this PR. The changeset says a plugin's screens can open a teammate, a task or
a sheet, and names the calls.

## What stays as it is

- Every plugin written today. The calls are added; none is renamed or removed.
- Sidebars, sections and their items are told nothing. An item still opens the sheet it names.
- A card in the conversation still gets only its data.
- In a panel tab, `openSheet` on the open sheet still closes it, as it does today. The new calls
  only ever open.
- Back from a task goes to the conversation, not to the sheet it was opened from.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The page's own ways to select a teammate and open a popup (`App`) | **Builds on.** The calls are those, handed on |
| `openSheet(key, item?)` on a panel tab and a reply button | **Keeps**, and gives it to sheets |
| [FIX-3319 D2](../FIX-3319/DECISIONS.md#d2): what a panel tab is told | **Keeps.** Two calls are added |
| [FIX-3365 D1](../FIX-3365/DECISIONS.md#d1): what a reply button is told | **Keeps.** Two calls are added |
| The page address (`?worker=`, `?task=`) | **Leaves alone.** It stays private to Teammates |
| Another way for a plugin to open these | **None public.** Searched `openSheet`, `onOpen`, `selectWorker`, `address` across `packages/teammates`, `packages/app` and `packages/ui`. A plugin can fake a Back step to reach the private address |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `openTeammate(workerId)`, `openTask({ sessionId, taskId })` | `openSheet` | It opens only a plugin's own sheets. Both call what a click in Teammates calls |
| `TeammatesLinks`, the type of the three calls | The three props types | They now share it, so a new screen gets all three |

| The debt | |
|---|---|
| **Removes** | The reply buttons' own `openSheet`. One set of calls serves all three screens |
| **Adds** | Two names plugins will rely on. Permanent by design |
| **Leaves** | `openSheet` closes an open sheet from a panel tab and nowhere else (FIX-3319). Sidebars can't open these (FIX-3345). Sheets aren't in Back (FIX-3275) |

**Net: up, a little.** Two calls, all in Teammates. No framework package changes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** what a plugin shows, it can
open. If wrong: plugins stay pictures of your team that you can't use.

**[The debt](#whats-already-here-and-the-debt), net up a little:** two calls. If wrong: names we
have to keep for plugins.

1. **[D1](DECISIONS.md#d1) · Sheets, panel tabs and reply buttons get the calls. Sidebars
   don't.** If wrong: a plugin's sidebar list takes two clicks where one would do.
2. **[D2](DECISIONS.md#d2) · Three named calls, not one that takes an address.** If wrong: each
   new kind of thing to open needs a new name.

**Open: none.** Number 1 is the one to weigh.

Feature · `teammates` · small · no epic
