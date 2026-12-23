# FIX-3413 · A card in a conversation opens things

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **is shown a plugin's card in a conversation** | Reads it, then looks for the plugin's screen and finds the record there | Presses the card and is on the record |
| **writes a plugin** | Packs the whole screen into the card, or opens a full window over the chat | Keeps the card short and opens the page |

## The goal, and how we'll know it's met

**A plugin's card leads to what it is about, as every other plugin screen does.**

| Is it the right goal? | |
|---|---|
| **The real need** | A page, a sheet, a panel tab and a reply's button can each open things. The card, which is where a teammate shows its work, can't |
| **Smaller, and rejected** | `openPage` alone. The other three are the same change |
| **Bigger, and not this issue's** | A card that knows which teammate or conversation it is in |
| **Not done if** | A card's own item can be replaced by what the page hands it · Teammates' own lines are drawn differently |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-card-opens-its-page/` · model n/a (scripted) · headless Chromium |
| **Signal** | `a:open` · `a:back` |
| **Anti-game** | Two cards, the second pressed, and the page says which record it is on |
| **Control that must fail** | `item-only` must fail `a:open` |

## What changes

```mermaid
flowchart LR
  T["a tool writes a card"] --> C["the plugin's card<br/>in the conversation"]
  L["Teammates' four links"] -->|"now handed to it"| C
  C -->|"openPage(key, id)"| P["the plugin's page,<br/>on that record"]
```

```tsx
export default function QuoteCard({ item, openPage }) {
  return <button onClick={() => openPage("quotes", item.value.id)}>Open quote</button>;
}
```

**Docs:** the changeset names the props. Plugin Builder's `plugin-ui` skill says when to use them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The four links ([FIX-3398](../FIX-3398/SPEC.md), [FIX-3345](../FIX-3345/SPEC.md)) | **Reuses** them, unchanged |
| `item-renderers.renderers`, the slot cards fill | **Extends** what its fills are drawn with |
| FIX-3333's decision that a card gets only its item | **Revisits** it, as it said to once a card needed to open something |

| Adds | Existing piece considered | Why it doesn't fit |
|---|---|---|
| `RendererPropsProvider`, in `@flow-state-dev/app/react` | A prop on `UiRenderers` | `UiRenderers` is above the app, which is what knows how to open things |

**Net: up, by one small provider.**

## Sign off

1. **[D1](DECISIONS.md#d1) · Any app can hand its card renderers props.** If wrong: one more name in
   the app kit that only Teammates uses.

Feature · `app`, `teammates` · small · after FIX-3278's content tabs
