# FIX-3333 · Plugins add their own cards to the conversation

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin that shows its work as cards** (a game-dev plugin: concept, prototype, playtest) | Can draw cards only in a panel tab or a sheet. In the chat, its tool call is one step line | Its tool writes a data item; the plugin's renderer fill draws it as a card in the worker's conversation |
| **reads a worker's conversation** | Sees the plugin's tool call as a step | Sees the plugin's card where the turn wrote it, in the conversation and in a task's steps popup |
| **installs a plugin with a card** | — | The card draws after the restart that adds the plugin. No page build |
| **writes a plugin whose fill names one of Teammates' own lines** (`message`, `workforce:task`) | — | Teammates keeps its own line. The plugin adds cards, it never replaces one |
| **has no plugin with a card** | Today's conversation | Today's conversation, line for line |
| **asks Plugin Builder for a plugin with chat cards** | It knows panel tabs, sheets and sidebars only | Its UI skill names the card slot, its key and its props |

## The goal, and how we'll know it's met

**A plugin's tool can put a card of the plugin's own design into a worker's conversation.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, 2026-12-19: "custom conversation cards / message renderers … so that we could showcase different parts of the game dev process using visual cards" |
| **Smaller, and rejected** | A panel tab or sheet with the cards. It works today, but it is beside the chat, not in it: the person reads the turn and the card in two places |
| **Bigger, and not this issue's** | A card that opens a plugin's sheet on click ([D3](DECISIONS.md#d3)). A card that takes the place of its tool call's step. Plugins that restyle Teammates' own lines |
| **Not done if** | A plugin card draws only after a page build · a plugin replaces a Teammates line · a plugin card is a line in the conversation but the unread count or the empty state ignores it |

```mermaid
flowchart LR
  F["packed Teammates · scripted model · fixture plugin 'stage-cards' added at serve time"] --> A["the person asks the worker for a stage card"]
  A --> T["the tool writes data item stage-cards:stage · title drawn per run"]
  T --> C["the conversation, in a real browser"]
  C -->|"a card with the drawn title, drawn by the plugin's fill"| P["PASS"]
  X["control · the plugin without its renderer fill"] -.-> A
  C -.->|"under the control"| N["must FAIL · no card"]
```

The card's title is drawn per run and lives only in the item's value, so only the plugin's fill
can put it on screen.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-plugin-draws-its-card/` · scripted model (no key) · run at completion · verdict in the build PR |
| **Signal** | The conversation shows the plugin's card element with the run's title. The worker's reply message still draws as Teammates' message line |
| **Input** | Fixture plugin `stage-cards`: a tool `showStage` (`ctx.emit.data("stage-cards:stage", { title, stage })`), and a fill `item-renderers.renderers` → `data:stage-cards:stage` |
| **Anti-game** | Read the page's DOM, not the store or the item stream |
| **Control that must fail** | `GOAL_CONTROL=no-renderer`: the same plugin without the renderer fill. No card draws; the signal FAILS |
| **Unit level** | A plugin data item is a line once its fill loads, and counts as drawn (`drawsLine`) · a fill keyed `message` does not replace Teammates' message line · with no fill, `conversationLines` output is today's |

## What changes

```mermaid
flowchart LR
  subgraph before["Today"]
    I1["plugin data item"] --> R1["teammatesRenderers (fixed)"] --> X1["no renderer: a record, no line"]
  end
  subgraph after["After"]
    I2["plugin data item"] --> R2["one registry: plugins' fills under teammatesRenderers"] --> C2["the plugin's card, in the conversation"]
  end
```

The same item; the only difference is which registry decides whether it is a line.

```diff
  // packages/teammates/host.mts: the kits Teammates installs
    teammates(),
    options.sidebar ?? teammatesSidebar(),
+   itemRenderers(),
    ...(options.kits ?? []),
```

```diff
  // a plugin's kit
- requires: [TEAMMATES_KIT, WORKFORCE_KIT],
+ requires: [TEAMMATES_KIT, WORKFORCE_KIT, ITEM_RENDERERS_KIT],   // { kitName: "item-renderers", … }
  contributes: ({ config }) => ({
    [WORKFORCE_KIT.slots.uses]: [stageCardsMixin],               // showStage: ctx.emit.data("stage-cards:stage", value)
+   [ITEM_RENDERERS_KIT.slots.renderers]: {
+     "data:stage-cards:stage": { entry: uiEntry("stage-card.tsx") },   // default export ({ item }) => <article>…</article>
+   },
  }),
```

**The page.** Teammates reads the renderers slot once, through app's `UiRenderers`, with its own
`teammatesRenderers` over it, around the whole page (under `AppProvider`), because the
conversation followers sit outside each conversation's `FlowProvider`. Every place that decides
whether an item is a line (`conversationLines`) gets that one merged registry, where today each
passes the module constant: the follower, a task's feed (`tasks.ts`), the message popup
(`Popups.tsx`). The conversation's and the steps popup's `FlowProvider`s already merge over the
parent, so they draw the cards as they are. `drawsLine` (unread count, empty conversation) needs no
change: it already counts any data line as drawn.

**Plugin Builder.** Its `plugin-ui` skill gains the card slot: the key (`data:<plugin>:<name>`),
the props (`{ item }`, the value at `item.value`), and how the tool writes the item. `plugin-kit`
gains the `requires` entry.

**Docs:** the plugins guide (a card in the conversation) changes at release. No new term.

## What stays as it is

- **Teammates' own lines** and their look: message, approval, task, report, result, draft and change cards.
- **The app kit's renderers slot** (`itemRenderers`, `UiRenderers`): used as it is, no change.
- **How a fill is built and served** (`buildUiFills`, `serveUiFills`): a renderer fill is one more fill.
- **Panel tabs, sheets and sidebars.**
- **How a tool writes a data item** (`ctx.emit.data`).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `itemRenderers` kit and its `renderers` slot, keyed `data:<dataType>` (FIX-3178) | **Reuses.** Teammates installs it |
| `UiRenderers`: the slot's fills as a `RendererRegistry`, the app's own over it, each fill in an error boundary | **Reuses** at Teammates' root, with `teammatesRenderers` |
| `conversationLines`: a data item with no renderer in the registry is a record, not a line | **Reuses.** Given the merged registry, a plugin card becomes a line |
| The kit merge refuses one key filled by two kits, naming both | **Reuses** for two plugins with one card type |
| `teammatesRenderers`, read as a module constant in six places | **Changes**: the constant stays Teammates' own part; the readers take the merged registry |

| Adds | Existing piece considered | How composed |
|---|---|---|
| A plugin card | A Teammates-only `teammates.slots.cards` ([D1](DECISIONS.md#d1), rejected) | **Nothing new**: a fill of the app's renderers slot |
| One registry the page reads | `UiRenderers` as it is | **Composed**: Teammates wraps its tree in it |

| The debt | |
|---|---|
| **Removes** | The gap where `itemRenderers` was built for plugins and no app installed it |
| **Adds** | One kit in Teammates' list; the merged registry passed where the constant was read |
| **Leaves** | A plugin card can't open a sheet ([D3](DECISIONS.md#d3)) or stand in for its tool call's step |

**Net: flat.** No new API. A slot already built for this gets its first app.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin draws its own card in
the chat. If wrong: plugins that show their work only beside the chat.

**[The debt](#whats-already-here-and-the-debt), flat:** one kit installed, one registry passed
around. If wrong: nothing to remove later; the slot is the app kit's.

1. **[D1](DECISIONS.md#d1) · Reuse the app kit's renderers slot, not a Teammates slot.** The one
   to weigh. If wrong: plugin authors write `item-renderers` beside `teammates` in `requires`.
2. **[D2](DECISIONS.md#d2) · Teammates keeps the last word: a plugin adds cards, never replaces a
   Teammates line.** If wrong: no plugin can restyle messages or task cards.
3. **[D3](DECISIONS.md#d3) · A card gets `{ item }` only; opening a sheet from a card is
   later.** If wrong: a card that wants a click-through waits for a follow-up.

**Open: none.** Each has a recommendation; D1 is the one to weigh.

Feature · `teammates` · small · project Teammates and plugins · related FIX-3178, FIX-3319
