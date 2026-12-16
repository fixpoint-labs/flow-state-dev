# FIX-3272 · Sidebars a plugin can add, a left rail of sidebars and pins, and a right panel with its own rail

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **talks to two teammates all day** | Finds them in the team list each time, among everyone else | Pins both from their headers, which brings the rail. One click, or ⌥0 for the first, from any sidebar |
| **writes a plugin** | Can add a section under the team list (a "tab" today, though it's a section), and items and sheets | Can add a whole sidebar of its own (`sidebars`), or a section of the default sidebar (`sections`, today's `tabs` renamed), with its items and sheets |
| **installed a plugin that adds its own sidebar** | (no such thing today) | Gets the rail, with Team first and the plugin's icon below a divider. Clicking it shows only that sidebar |
| **has no plugin sidebar and pins nobody** | Sees the sidebar | Sees the same sidebar and no rail: there is only one thing to show |
| **wants more room for the conversation** | Collapses the left sidebar to a strip of every teammate's icon. The right panel can't fold | Folds the left list panel to the rail and folds the right panel by clicking its open tab |
| **comes back tomorrow** | Sees the sidebar as they left it, in the same browser | Sees the same pins, the same open sidebar and the same folds, in the same browser. The desktop app keeps them across a relaunch once it keeps one address (FIX-3286) |
| **has a teammate waiting on them** | Sees the *you* pill on that teammate's row | Same row, plus a dot on Team's rail icon, or on its pin, when the list holding it is out of sight |
| **uses a narrow window** | The sidebar starts as the icon strip and opens over the conversation. Below 1280px the right panel becomes a drawer from a notch button (FIX-3260, #6554) | Both sides behave alike: the list panel starts folded to the left rail, and below 1280px the right panel lies over the conversation as #6554's drawer, opened from the right rail, not the notch ([D5](DECISIONS.md#d5)) |

## The goal, and how we'll know it's met

**A plugin adds a sidebar of its own, or a section of the default one, through the `teammates`
kit's slots; a person pins the teammates they use to a rail that shows only when there is more
than the default sidebar, switches between sidebars there, folds either panel, and the app opens
the same way next time.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake's full Workstation prototype ([Full prototype](https://claude.ai/artifact/AkVhcErEvjqoGb34t6Nayo#page-proto)): "sidebars on both sides and the ability to pin". And Jake, on review: UI slots are what drive this; it is how people expand the Workstation with their own sidebars and tabs. Every later piece of [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271) lands in one of these areas |
| **Smaller, and rejected** | "Restyle the sidebar as a rail." Looks like the prototype, but nothing is pinned and nothing is remembered, so the person still hunts through the list |
| **Bigger, and not this issue's** | Pins inside a panel (*Pin in Workstreams*), the Inbox tab, the Team directory, ⌘K for everything. FIX-3279, FIX-3273, FIX-3276, FIX-3274 own them |
| **Not done if** | A plugin can't add a sidebar without Teammates' code · the rail shows with only the default sidebar and no pin · the pin is gone after a reload · folding the right panel hides its rail too · a teammate's *needs you* stops counting while its list is out of sight |

```mermaid
flowchart LR
  I["Teammates' host · no model · a plugin section and a plugin sidebar"] --> A["pin a teammate from its header · reload"]
  A --> R["what headless Chromium draws in the rail and both panels"]
  R -->|"pin still on the rail and opens its conversation · plugin sidebar is a rail icon · right panel folds, its rail stays"| P["PASS"]
  C["control · today's main"] -.-> A
  R -.->|"under the control"| F["must FAIL · no pin button"]
```

The check reads only what the browser draws after a real reload. The dashed path is today's
`main`, which has no rail and no pin, and it must fail.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/pins-a-teammate-to-the-rail/` · model n/a · run by the implementer at completion · verdict in the build PR |
| **Signal** | `a:pinned` the rail starts with no pins and gains the pinned teammate; clicking it opens its conversation · `a:plugin-sidebar` the plugin's sidebar is a rail icon after Team whose body replaces the default sidebar, and the plugin's section is no icon · `a:reload` the pin is still there after a reload, with the same open sidebar · `a:right-fold` clicking the open right tab folds the panel and leaves its rail; clicking again opens it · `a:folds-kept` the left panel folded and the right panel folded are both still folded after a reload. And in `goals/app-kit/a-plugin-section-in-teammates/` (today's plugin-tab goal, renamed): `a:no-rail` with a plugin section but no plugin sidebar and no pin, no rail is drawn |
| **Input** | Teammates' own host on a fresh store, with a plugin kit that fills a section and one that fills a sidebar. Any other teammate, title or order must pass too |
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

Left to right: the rail (logo, pins, the Team sidebar, plugin sidebars below a divider,
Settings), the list panel of the sidebar that's open, the conversation, the right panel, and its
rail of icon tabs. The left rail shows only when there is more than the default sidebar: a
plugin's sidebar or a pin, or a folded or narrow panel to open again. Without it, Settings and the
fold sit in the panel's header ([D4](DECISIONS.md#d4)).

**The slots** ([D2](DECISIONS.md#d2)), what a plugin fills to expand the Workstation:

| Slot | What it adds | Today |
|---|---|---|
| `teammates.slots.sidebars` | A sidebar of its own: an icon on the rail and a whole list panel (`title`, `order`, `entry`) | new |
| `teammates.slots.sections` | A section of the default sidebar, under its header and fold | `tabs`, renamed |
| `teammates.slots.sectionItems` | An item in a section, keyed `<section>/<item>`, that may open a sheet | `tabItems`, renamed |
| `teammates.slots.sheets` | What an item opens | unchanged |

The right panel's tabs as a slot are FIX-3278's.

**Docs:** none in this PR. User docs are written at release; the changesets say a plugin can
add a sidebar, `tabs` is now `sections`, and the rail with pins and both folds. The Teammates screenshots (`screenshots.mts`) are
retaken.

## What stays as it is

- How a plugin fills a slot, and the sheet slot. `tabs` and `tabItems` are renamed, not reshaped: neither has shipped.
- The team list's rows: what each shows, the *you* pill, unread counts, notifications.
- The right panel's three tabs and what each lists.
- The page's address: pins and folds are not in it.
- One conversation per teammate. Several sessions per teammate is FIX-3168.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `SidebarTabs` draws every `tabs` fill, stacked, each in a `SidebarSection` with a fold | **Renames** to `SidebarSections`, drawing the default sidebar; beside it, each `sidebars` fill's body, the open one shown and the others mounted and hidden |
| `useSidebar`: collapse the sidebar to a rail of every teammate's icon | **Replaces.** Folds the list panel; the rail is pins and sidebars ([D3](DECISIONS.md#d3)) |
| `useSidebarSectionOpen`: remembered fold per stacked section | **Leaves alone.** Every section keeps its header and fold |
| `usePanelTab`: the right panel's open tab per teammate | **Builds on.** The fold is one more remembered value beside it |
| `ConversationNotch` actions (Edit, More) | **Extends.** Gains Pin |
| Anything that pins today | **None.** Searched `pin`, `favorite`, `star` in `packages/teammates`, `packages/app`, `packages/ui`. Shift Manager pins nothing either |
| FIX-3179's tab and item slots, unreleased | **Renames** them to `sections` and `sectionItems` and keeps every decision: built-ins are fills of the same slot, a withheld one is left out |
| FIX-1822: left nav and content sidebar each collapse (Shift Manager, `packages/shift-manager/lib/panels.ts`) | **Leaves alone.** A different app; the nearest prior art for the fold and narrow rules, copied as a pattern, not shared |
| FIX-3260 (#6554): below 1280px the right panel is a drawer, opened from a notch `aside` button, its open state reset when the window crosses 1280px | **Composes** ([D5](DECISIONS.md#d5)). Keeps the drawer (no column, backdrop, Escape). Removes the notch button: the right rail opens it. Removes the resetting drawer state: one fold, the rail's. #6554 can land first |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Rail pins, kept in this browser | `useSidebarSectionOpen`, `usePanelTab`: the same browser-kept pattern | Composed: one more key in the same pattern, `teammates.railPins` ([D1](DECISIONS.md#d1)) |
| The `sidebars` slot | Reusing `tabs` with a flag for "its own rail icon" | A sidebar is a whole panel and a section is a part of one: two slots, each with one meaning ([D2](DECISIONS.md#d2)) |
| Rail icons | A new `icon` field on the `sidebars` slot | Not added: Team gets a fixed icon and a plugin sidebar its title's initial ([D2](DECISIONS.md#d2)) |

| The debt | |
|---|---|
| **Removes** | The collapse-to-teammate-icons rail and its compact rows; the `collapsed` prop a tab's body got (`TeammatesTabProps`), since a body is never drawn while the panel is folded, and the decision-log example's rail form that read it; the word "tab" for what is a section |
| **Adds** | Pins kept per browser, so a second browser starts with none. On the desktop app every kept choice, pins included, is lost on relaunch today because each launch gets a new port: FIX-3286 pays that for all of them at once. FIX-3279 decides whether pins move to the server with panel pins |
| **Leaves** | The sidebar-tabs test race (FIX-3248) |

**Net: flat.** One slot, one remembered list and two rails are added; the icon-strip mode and the tab body's fold prop go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin can add a sidebar or
a section, pins on a rail that shows only when needed, both panels fold, all of it remembered.
If wrong: a rail that looks like the prototype and no way for a plugin to use it.

**[The debt](#whats-already-here-and-the-debt), net flat:** browser-kept pins are added, the
icon-strip mode and the tab body's `collapsed` prop go. If wrong: pins that don't follow a person
to the desktop app until FIX-3286 lands.

1. **[D1](DECISIONS.md#d1) · Pins are yours, kept in this browser, and none to start.** If
   wrong: someone on two machines pins twice.
2. **[D2](DECISIONS.md#d2) · Two slots: `sidebars` for a sidebar of its own, `sections` (today's
   `tabs`) for a part of the default one.** If wrong: a plugin sidebar with a poor icon until the
   slot grows an `icon` field.
3. **[D3](DECISIONS.md#d3) · The panels fold, the rails never do.** If wrong: someone who
   wanted every teammate's icon in the strip loses it, and pins it instead.
4. **[D4](DECISIONS.md#d4) · No rail while the default sidebar is all there is.** If wrong: the
   rail appears the first time you pin, which can surprise.

5. **[D5](DECISIONS.md#d5) · On a narrow window the right panel is #6554's drawer, opened from
   its rail; the notch button goes.** If wrong: one more click on a phone than #6554 alone.

**Open: none.** Number 2 is the one to weigh.

Feature · `teammates` · medium · epic [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271)
