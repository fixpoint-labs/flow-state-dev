# FIX-3333 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked on 2026-12-19 whether a plugin can define custom conversation cards, to show a game-dev
process as visual cards. Today it cannot: Teammates draws the conversation through its own
registry, and the app kit's renderers slot, built for this (FIX-3178), is installed by no app.
D1 to D3 are engineering calls, made here with a recommendation.

## The tree

```mermaid
flowchart TD
  I["FIX-3333"] --> D1["D1 · reuse app's itemRenderers slot"]
  D1 -.->|"rejected"| X1["teammates.slots.cards, a Teammates-only slot"]
  I --> D2["D2 · Teammates keeps the last word"]
  D2 -.->|"rejected"| X2["a plugin may replace a Teammates line"]
  I --> D3["D3 · a card gets { item } only"]
  D3 -.->|"later"| X3["{ item, openSheet, workerId }"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Reuse the app kit's renderers slot, not a Teammates slot

![D1 trade-off: the app kit renderers slot, chosen, beside a Teammates-only cards slot. Decides it: another app on the kit draws the same card](figures/d1-reuse-the-slot.svg)

| | |
|---|---|
| **Instead of** | `teammates.slots.cards`, keyed by data type, declared beside `panelTabs` and `sheets` |
| **Because** | `itemRenderers` (`@flow-state-dev/app/kit`) already is this slot: keyed `data:<dataType>`, built and served like every UI fill, turned into a registry by `UiRenderers` with an error boundary per fill. FIX-3178 built it so plugins fill renderers by item type in any app. A Teammates slot would be a second spelling of it, and a card written for Teammates would not draw in another app on the kit |
| **Locks in** | Teammates installs `itemRenderers()`. A plugin with a card `requires` the `item-renderers` kit and fills `item-renderers.renderers`. An app on the Teammates host that drops the kit drops plugin cards |

It comes down to one slot for one job, across apps.

**What would change my mind:** Teammates needing card props no other app has (D3's `openSheet`).
Then a Teammates wrapper over the same slot, still not a second slot.

<a name="d2"></a>
## D2 · Teammates keeps the last word: a plugin adds cards, never replaces a Teammates line

![D2 trade-off: Teammates keeps its line, chosen, beside the plugin renderer winning. Decides it: a plugin cannot break a line](figures/d2-teammates-wins.svg)

| | |
|---|---|
| **Instead of** | The plugin's renderer over Teammates' own, so a plugin could restyle messages or task cards |
| **Because** | `UiRenderers` already merges the app's registry over the slot's. Teammates' lines carry its behaviour (answers, approvals, task streams under the six-connection limit); a plugin that replaces one can break the conversation, not just its look. The kit merge already refuses one key from two plugins |
| **Locks in** | A fill on a key Teammates draws (`message`, `suspension`, `data:workforce:task`, …) has no effect. A fill on a key Teammates leaves open (a plugin's own `data:` type) draws |

It comes down to who can break the chat: only Teammates.

**What would change my mind:** a real ask to theme Teammates' lines from a plugin. That is a
theme slot, not a renderer override.

<a name="d3"></a>
## D3 · A card gets `{ item }` only; opening a sheet from a card is later

![D3 trade-off: { item } only, chosen, beside the panel tab props. Decides it: the ask needs a card to look at](figures/d3-item-only.svg)

| | |
|---|---|
| **Instead of** | `{ item, workerId, sessionId, openSheet, SheetItem }`, the panel tab's props (FIX-3319) |
| **Because** | A registry renderer is drawn by react's `ItemRenderer` with `{ item }`; Teammates has no place to pass more without wrapping each fill. The card's value carries what it shows. The game-dev ask is a card to look at; nothing yet asks for a click-through |
| **Locks in** | The card reads `item.value`, and may read its plugin's views (`useView`) like any fill. No click-through to a sheet |

It comes down to the smallest card that meets the ask.

**What would change my mind:** the first plugin card that needs a sheet. Then Teammates wraps
the slot's renderers with its line context, one change in one place.

## Decided, not asked

- **Where the card sits:** where the item falls in the turn, as `conversationLines` already places
  a data item. A card keyed by its tool call would stand in for the call's step, but a plugin has
  no public way to get that key; out of scope.
- **Before the fill loads**, the item is not a line yet (no renderer, no line). It appears when the
  fill loads. A fill that failed to build or load draws nothing; its error goes to the console, as
  `UiRenderers` reports it.
- **Data type names:** not enforced. Plugin Builder's skill says to prefix with the plugin's name;
  the kit merge refuses a key two plugins fill.
- **One registry**, read wherever lines are decided or drawn, so the conversation, the unread
  count and the steps popup agree.

## Considered and dropped

- **A panel tab of cards.** Works today, but beside the chat, not in it (SPEC → smaller goal).
- **Model-written cards (`@flow-state-dev/ui/generative`).** The plugin, not the model, owns the
  card's design here.

## Analysis

**2026-12-19 · Right approach.** Reuse: the slot, its build, its registry and the line model are
all there ([Builds on / Adds](SPEC.md#whats-already-here-and-the-debt): nothing new). Other
frameworks' shape: shift-manager already reads the slot through a root `UiRenderers`, the same
shape. Should it exist: yes, Jake's ask. Major concern: none. New since: nothing changed the tree.

## How it got here

Jake's question and its answer (Teammates' own reading of its source) named the gap and the
unused hook. Reading `UiRenderers` and `conversationLines` showed that a plugin card needs the
merged registry wherever a line is decided, not only where it is drawn.

## Notes from review

- Codex, round 1: no major issues.
- Cursor, round 1: the followers sit outside each conversation's `FlowProvider`, so `UiRenderers` wraps the page, not the chat. Folded into SPEC → *The page*. The steps popup was in *Not done if* but not in the signal: dropped from *Not done if*; the popup draws through the same merged provider.
- Cursor, round 1, for the implementer: shift-manager reads `useFlowContext().renderers` under a root `UiRenderers`, simpler than passing the registry by hand. Recorded; the implementer weighs it against Teammates' rule that `src/app/` does not grow.
- Greptile, round 1: a before-and-after figure was missing (added, as mermaid), and *Analysis* had no date or objectives (added). Round 2 asked again for SVG trade-off figures for D1–D3, one per signed decision; added under each card.

**Open: none.**
