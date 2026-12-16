# FIX-3272 · Two sidebars: a left rail of tabs and pins, and a right panel with its own rail

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **talks to two teammates all day** | Finds them in the team list each time, among everyone else | Pins both to the rail from their headers. One click, or ⌥0 for the first, from any tab |
| **installed a plugin that adds a sidebar tab** | Gets one more section stacked under the team list, so the list grows long | Gets one more icon on the rail, below a divider. Clicking it shows only that tab's list |
| **wants more room for the conversation** | Collapses the left sidebar to a strip of every teammate's icon. The right panel can't fold | Folds the left list panel (the rail stays) and folds the right panel by clicking its open tab |
| **comes back tomorrow** | Sees the sidebar as they left it, in the same browser | Sees the same pins, the same rail tab and the same folds, in the same browser. The desktop app keeps them across a relaunch once it keeps one address (FIX-3286) |
| **has a teammate waiting on them** | Sees the *you* pill on that teammate's row | Same row, plus a dot on its rail tab, or on its pin, when the list holding it is out of sight |
| **uses a narrow window** | The sidebar starts as the icon strip and opens over the conversation | The rail stays; the list panel starts folded and opens over the conversation |

## The goal, and how we'll know it's met

**A person keeps the teammates they use pinned on a rail that is always in reach, switches the
left panel between the team and each plugin's tab, and folds either panel, and the app opens the
same way next time.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake's full Workstation prototype ([Full prototype](https://claude.ai/artifact/AkVhcErEvjqoGb34t6Nayo#page-proto)): "sidebars on both sides and the ability to pin". Every later piece of [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271) lands in one of these areas |
| **Smaller, and rejected** | "Restyle the sidebar as a rail." Looks like the prototype, but nothing is pinned and nothing is remembered, so the person still hunts through the list |
| **Bigger, and not this issue's** | Pins inside a panel (*Pin in Workstreams*), the Inbox tab, the Team directory, ⌘K for everything. FIX-3279, FIX-3273, FIX-3276, FIX-3274 own them |
| **Not done if** | The pin draws but is gone after a reload · a plugin tab still stacks under the team list · folding the right panel hides its rail too · a teammate's *needs you* stops counting while its list is out of sight |

```mermaid
flowchart LR
  I["Teammates' host · no model · one plugin tab"] --> A["pin a teammate from its header · reload"]
  A --> R["what headless Chromium draws in the rail and both panels"]
  R -->|"pin still on the rail and opens its conversation · plugin tab is a rail icon · right panel folds, its rail stays"| P["PASS"]
  C["control · today's main"] -.-> A
  R -.->|"under the control"| F["must FAIL · no pin button"]
```

The check reads only what the browser draws after a real reload. The dashed path is today's
`main`, which has no rail and no pin, and it must fail.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/pins-a-teammate-to-the-rail/` · model n/a · run by the implementer at completion · verdict in the build PR |
| **Signal** | `a:pinned` the rail gains the pinned teammate and clicking it opens its conversation · `a:reload` it is still there after a reload, with the same rail tab · `a:plugin-tab` the plugin's tab is a rail icon whose list replaces the team list · `a:right-fold` clicking the open right tab folds the panel and leaves its rail; clicking again opens it |
| **Input** | Teammates' own host on a fresh store, with a plugin kit that fills a tab. Any other teammate, tab title or order must pass too |
| **Anti-game** | Reads the drawn page only, never `localStorage` or the fills view |
| **Control that must fail** | Today's `main`: fails `a:pinned` (no Pin in the header) |

## What changes

```
 rail   list panel               content                         right panel     rail
┌────┬────────────────┬──────────────────────────────────┬──────────────────┬────┐
│ ◆  │ Team           │        ( notch · Pin )            │ Tasks            │ ☑  │
│────│  Lead       ●  │                                  │  Running         │ ⑂  │
│ L  │  Researcher    │   conversation                   │  Waiting on You  │ ↻  │
│ R  │  Writer        │                                  │                  │    │
│────│ Contributors   │                                  │                  │    │
│ T  │  Scribe        │                                  │                  │    │
│────│                │                                  │                  │    │
│ U  │                │   composer                       │                  │    │
│ ⚙  │ Hire · Notify  │                                  │                  │    │
└────┴────────────────┴──────────────────────────────────┴──────────────────┴────┘
```

Left to right: the rail (logo, pins, the Team tab, plugin tabs below a divider, Settings), the
list panel of the rail tab that's open, the conversation, the right panel, and its rail of icon
tabs. Either panel folds; neither rail does.

**Docs:** none in this PR. User docs are written at release; the changeset says the sidebar is
now a rail with pins and both panels fold. The Teammates screenshots (`screenshots.mts`) are
retaken.

## What stays as it is

- The `teammates` kit's slots (`tabs`, `tabItems`, `sheets`) and how a plugin fills them.
- The team list's rows: what each shows, the *you* pill, unread counts, notifications.
- The right panel's three tabs and what each lists.
- The page's address: pins and folds are not in it.
- One conversation per teammate. Several sessions per teammate is FIX-3168.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `SidebarTabs` draws every `tabs` fill, stacked, each in a `SidebarSection` with a fold | **Extends.** Draws the open rail tab's fills; the others stay mounted and hidden |
| `useSidebar`: collapse the sidebar to a rail of every teammate's icon | **Replaces.** Folds the list panel; the rail is pins and tabs ([D3](DECISIONS.md#d3)) |
| `useSidebarSectionOpen`: remembered fold per stacked tab | **Leaves alone.** Every tab keeps its header and fold inside the list panel |
| `usePanelTab`: the right panel's open tab per teammate | **Builds on.** The fold is one more remembered value beside it |
| `ConversationNotch` actions (Edit, More) | **Extends.** Gains Pin |
| Anything that pins today | **None.** Searched `pin`, `favorite`, `star` in `packages/teammates`, `packages/app`, `packages/ui`. Shift Manager pins nothing either |
| FIX-3179's tab and item slots | **Keeps** every decision. The rail draws the same fills |
| FIX-1822: left nav and content sidebar each collapse (Shift Manager) | **Leaves alone.** A different app; the same idea, here for Teammates |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Rail pins, kept in this browser | `useSidebarSectionOpen`, `usePanelTab`: the same browser-kept pattern | Composed: one more key in the same pattern, `teammates.railPins` ([D1](DECISIONS.md#d1)) |
| Rail tab icons | A new `icon` field on the `tabs` slot | Not added: built-ins get fixed icons and a plugin tab its title's initial ([D2](DECISIONS.md#d2)) |

| The debt | |
|---|---|
| **Removes** | The collapse-to-teammate-icons rail and its compact rows; the `collapsed` prop a tab's body got (`TeammatesTabProps`), since a tab's body is never drawn while the panel is folded, and the decision-log example's rail form that read it |
| **Adds** | Pins kept per browser, so a second browser starts on the default pin. On the desktop app every kept choice, pins included, is lost on relaunch today because each launch gets a new port: FIX-3286 pays that for all of them at once. FIX-3279 decides whether pins move to the server with panel pins |
| **Leaves** | The conversation is 0px wide on a phone (FIX-3260). The sidebar-tabs test race (FIX-3248) |

**Net: flat.** One remembered list and two rails are added; the icon-strip mode and plugin-tab folds go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** pins on the rail, one rail tab
at a time, both panels fold, all of it remembered. If wrong: a rail that looks like the
prototype and saves nobody a click.

**[The debt](#whats-already-here-and-the-debt), net flat:** browser-kept pins are added, the
icon-strip mode and the tab body's `collapsed` prop go. If wrong: pins that don't follow a person
to the desktop app until FIX-3286 lands.

1. **[D1](DECISIONS.md#d1) · Pins are yours, kept in this browser, and the first teammate is
   pinned until you change them.** If wrong: someone on two machines pins twice.
2. **[D2](DECISIONS.md#d2) · Team is one rail tab (Contributors folds under it); each plugin
   tab is its own rail icon, drawn from its title.** If wrong: a plugin tab with a poor icon
   until the slot grows an `icon` field.
3. **[D3](DECISIONS.md#d3) · The panels fold, the rails never do.** If wrong: someone who
   wanted every teammate's icon in the strip loses it, and pins it instead.

**Open: none.** Number 1 is the one to weigh.

Feature · `teammates` · medium · epic [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271)
