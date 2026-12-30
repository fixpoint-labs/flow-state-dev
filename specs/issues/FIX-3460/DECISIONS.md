# FIX-3460 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3460 · two lists on a rail"] --> D1["D1 · a plugin's teammate follows its setting"]
  I --> D2["D2 · a new hire starts under Sessions"]
  I --> D3["D3 · the rail always shows · two groups you order"]
  D1 -.->|"a daily teammate stuck in a fold"| X1["From plugins as its own place"]
  D2 -.->|"the app and the server disagree on the default"| X2["Direct Reports picked first"]
  D3 -.->|"pins and lists run together"| X3["one mixed order"]
```

The epic already settled that `userSession` decides the list, and that Chief of Staff is always
pinned ([D4](../../epics/FIX-3458/DECISIONS.md#d4)). These are the calls it left.

<a name="d1"></a>
## D1 · A plugin's teammate goes in the list its setting names

| | |
|---|---|
| **Instead of** | Keeping every plugin's teammates in one *From plugins* place, whatever they are set to |
| **Because** | The epic's rule is that `userSession` sorts every worker. A teammate you talk to daily is a direct report even when a plugin brought it. Each list keeps its own *From plugins* fold at the end, with the plugin's name, so your own team stays first |
| **Locks in** | A plugin's author picks the list first. The person can change it in *Edit*. This amends [FIX-3414 D1](../FIX-3414/DECISIONS.md#d1), which said a plugin can't choose. An edit makes your own copy of a teammate, as any edit does today, so later changes to its description or skills in the plugin don't reach it |

**What would change my mind:** plugins mark helpers `ongoing` to be seen more.

![D1 trade-off: the list its setting names, chosen, beside one place for every plugin. Decided by a plugin teammate you use daily; the price is that a plugin's author picks its first place](figures/d1-plugins.svg)

It comes down to a plugin teammate you use daily: one shared place keeps it in a fold.

<a name="d2"></a>
## D2 · A new hire starts under Sessions, and so do Researcher and Writer

| | |
|---|---|
| **Instead of** | *Direct Reports* picked first in the form, and set on every teammate we ship |
| **Because** | A worker that doesn't say is `as-needed` everywhere else: a file, a plugin, and a teammate that Chief of Staff hires. With one default, a teammate goes to the same place however it was hired. The field shows the choice before you hire. Of the ones we ship, Chief of Staff and Plugin Manager run work with you and file it as tasks: Chief of Staff for anything, Plugin Manager for plugins. Researcher and Writer do the work themselves |
| **Locks in** | On a fresh install *Direct Reports* holds Chief of Staff and Plugin Manager. Researcher and Writer are under *Sessions*. The app opens the list the new teammate is in, so you see where it went. A teammate hired before this is under *Sessions* until you change it. Changing the list of one we ship is an edit like any other: it makes your own copy, marked edited, that later changes to the shipped one don't reach, and *Reset* undoes the list with the rest |

**What would change my mind:** most people switch the field to *Direct Reports*.

![D2 trade-off: Sessions picked first, chosen, beside Direct Reports picked first. Decided by a teammate hired another way; the price is one more pick for a daily teammate](figures/d2-new-hire.svg)

It comes down to a teammate hired another way: two defaults put the same hire in two places.

<a name="d3"></a>
## D3 · The rail always shows, in two groups you order

| | |
|---|---|
| **Instead of** | One mixed order for pins, lists and plugins' items |
| **Because** | A pin opens a teammate, and the other items open a list or a page. Kept apart, a pin is always above the divider and a list below it. The rail always has three things on it now, so the layout without one has nothing left to do |
| **Locks in** | Chief of Staff is the first pin until you move it, also for someone who already has pins. It can move among the pins but can't be unpinned. A team without that worker starts with no pins. An item you haven't moved goes after the ones you have. It also ends FIX-3272's reason for one sidebar, that a second list hides behind a click: the epic wants two places. This supersedes [FIX-3272 D4](../FIX-3272/DECISIONS.md#d4) |

**What would change my mind:** people ask to put a list above their pins.

![D3 trade-off: two groups, chosen, beside one mixed order. Decided by finding an item on a full rail; the price is that a list can't go above a pin](figures/d3-rail.svg)

It comes down to finding an item on a full rail: in one mixed order, teammates and lists run together.

| Question | Answer |
|---|---|
| **Who owns the order?** | The person, in one browser |
| **Where is it kept?** | Where every kept choice is: `localStorage`. FIX-3286 owns whether that lasts, and keeps it on the desktop |
| **Who can change it?** | That person, on the rail |
| **Which apps read it?** | Workstation only |
| **What happens to today's values?** | Pins stay as they are. A saved open list of `team` opens *Direct Reports*, by the fallback every unknown list has today |

## Decided, not asked

- **The values we ship.** Chief of Staff and Plugin Manager are `ongoing`, and Plugin Builder is
  `none`. Researcher and Writer say `as-needed`, which is how they already behave. So does
  the example plugin's Archivist. The three coders run only tasks, so theirs say `none`,
  the one value the server takes for them.
- **A plugin that doesn't say** is `as-needed`. The skill that writes a plugin's worker says to
  state it.
- **Moving with the keyboard:** Alt+Shift+↑ or ↓ on a rail item that has the cursor.
- **⌥1–⌥9 follow the rail's order**, and ⌥0 is the first pin, as today.
- **Alt+↑ and Alt+↓ step through the open list**, top to bottom. With a plugin's list open, they
  step through *Direct Reports*.
- **An empty *Sessions*** says how a teammate gets there.
- **⌘K finds everyone**, in either list. Picking someone doesn't change the open list.
- **A teammate that waits on you** puts the dot on its list, and on *More* while that list is under it.
- **Items under *More*** can't be dragged. Moving another item down brings one out.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Both lists stacked in one panel | The epic: a list is open only while its rail item is selected |
| *Sessions* as a fill of the `sidebars` slot | The slot is made for a plugin's list. *Sessions* needs the teammate rows, their waiting dot and a place outside ⌘K's plugin pages, and an app that withheld the fill would leave teammates in no list |
| The list choice kept in the browser, so a shipped teammate moves without a copy | It breaks the epic's rule that the worker's own setting decides, and needs a second mechanism |
| `motion`'s reorder list | Settings already orders a list with the browser's own drag |
| The order kept on the server | FIX-3286 fixes every kept choice at once ([FIX-3272 D1](../FIX-3272/DECISIONS.md#d1)) |

## Analysis

2026-12-30, by a reader who didn't write this. **Right approach, with changes.** Reuse: extends the
pins' store, `RouteOrder`'s drag and the form's save. Prior art: Linear and Slack let each person
drag sidebar items into order. New since: nothing that moves this. Necessity: yes, at this size.

- **Folded:** the order uses the store FIX-3286 owns, as the epic says · *More* carries the waiting
  dot · an edit copies a teammate (D1) · what a fresh install shows is now in D2 and the sign-off ·
  the coders state `none` · a fourth goal check changes.

## Notes from review

For the implementer, from the first round on PR 7030:

- One function returns each list in the order it is drawn, own team first and then each plugin's. The
  rows, the fold, the dot on a closed list and Alt+↑/↓ all read it.
- The rail's items come from one place, already in order, each saying whether it is built in and
  which teammates its dot counts. The divider, ⌥1–⌥9, *More* and ⌘K read that.
- Drag and Alt+Shift+↑/↓ share one move function with Settings' `RouteOrder`.
- *From plugins* is drawn only in a list that has a plugin's teammate in it.

## How it got here

- **Draft** — the epic's D4 and ER-3 fix the rule; this builds on FIX-3272's rail and slots, and
  sets what happens to plugins' teammates, new hires and the rail's order.
- **Review, round 1** — *Sessions* is a second built-in rail item instead of a fill of the
  `sidebars` slot. The goal check also moves a folder's and a plugin's teammate. D2 says that moving a
  shipped teammate makes a copy. D3 stays at two groups, with one mixed order still what would replace it.
