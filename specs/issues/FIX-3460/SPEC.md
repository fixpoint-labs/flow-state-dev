# FIX-3460 · Direct Reports and Sessions in the sidebar, on a rail in your own order

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **works with one teammate all day and others now and then** | Finds them in *Team* or in *Experts*, by whether the teammate can hand work on | Finds the first under *Direct Reports* and the others under *Sessions*, because that is what each one is set to |
| **hires a teammate** | Can't say where it goes. It lands in *Experts* | Picks its list in the form. *Sessions* is already picked |
| **wants a teammate in the other list** | Can't move it | Changes the list in *Edit*, and it moves when they save |
| **installs a plugin with a teammate** | Finds it under *From plugins*, whatever it is for | Finds it in the list the plugin says, still under *From plugins* and the plugin's name |
| **opens Workstation with no pins and no plugins** | Sees no rail | Sees the rail: Chief of Staff, *Direct Reports*, *Sessions* |
| **uses some rail items more than others** | Gets Team first, then the plugins in the order they chose | Drags them into any order. It is the same after a reload |
| **has a teammate waiting on them in the list that's closed** | Sees a dot on Team | Sees the dot on the list that teammate is in, or on *More* when that list is under it |

## The goal, and how we'll know it's met

**Every teammate is in the list its own setting names, and a person can change that from the app.
One list is open at a time, and the rail keeps the order they put it in.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic: the sidebar "feels messy" because the app guesses who is an expert ([FIX-3458](../../epics/FIX-3458/SPEC.md), [D4](../../epics/FIX-3458/DECISIONS.md#d4)). Jake: direct reports and sessions are separate places |
| **Smaller, and rejected** | Rename *Team* and *Experts* and keep the guess. The words are right and the teammate is still in the wrong place |
| **Bigger, and not this issue's** | Starting, naming, finding and closing several sessions with one teammate (FIX-3168). Keeping pins and order when the desktop app restarts (FIX-3286) |
| **Not done if** | A teammate is sorted by its tools, its delegates or its name · *Experts* is still there · a hired teammate can't become a direct report, or loses its list on a reload · a worker set to `none` shows, or one that says nothing is in no list · one we ship doesn't say its value · Chief of Staff can be unpinned · the order can only be changed with a mouse · a list you can't see hides that someone waits on you |

```mermaid
flowchart LR
  I["a team folder and a plugin · one worker of each setting · no model"] --> A["open the app · hire · edit · move rail items · reload"]
  A --> R["what headless Chromium draws in the rail and each list"]
  R -->|"each worker is only in the list its setting names · the order holds"| P["PASS · goal met"]
  C["control · sort by delegates, as today"] -.-> A
  R -.->|"under the control"| F["must FAIL · a:sorted"]
```

The check reads the drawn page. The dashed path puts today's rule back, and the check must then
find a teammate in the wrong list.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstation-lab/sorts-teammates-by-their-setting/` · `run.mts` · model n/a · headless Chromium · run by the implementer at completion · verdict in the build PR |
| **Signal** | `a:sorted` each `ongoing` worker is under *Direct Reports* only, each `as-needed` one and one that says nothing is under *Sessions* only, and each `none` one is in neither · `a:one-open` picking a list, or a plugin's, hides the others, and no *Experts* is drawn · `a:moved` a teammate hired into *Direct Reports* is there, *Edit* moves it to *Sessions*, and a reload keeps it; *Edit* also moves a worker from the folder and one from the plugin, and the plugin's is still under *From plugins* · `a:order` a plugin's item goes above *Direct Reports* by drag, and back by keyboard, each kept after a reload · `a:pinned` Chief of Staff is pinned on a fresh start and has no *Unpin* |
| **Input** | A folder and a plugin, each with one worker per setting. In each, the `ongoing` worker hands nothing on and the `as-needed` one does, so today's rule gets both wrong. A second run swaps only those two settings, and the workers must swap lists. Other names, plugins and counts must pass too |
| **Anti-game** | Reads only what the browser draws, never `localStorage`, the roster or the slots' list. Folder and plugin workers use the same settings, so sorting by where a worker came from can't pass |
| **Control that must fail** | `GOAL_CONTROL=by-delegates` must fail `a:sorted` (and may fail `a:moved`) · `GOAL_CONTROL=order-not-kept` must fail `a:order` |

`pins-a-teammate-to-the-rail`, `plugin-teammates-in-one-place`, `a-plugin-section-in-workstation`
and `lists-who-you-can-talk-to` change to the new lists and must still pass. Unit tests cover the waiting dot on a closed list and on *More*, and
fail when a worker we ship doesn't say its `userSession`.

## What changes

![Today the rail shows only with a pin or a plugin, and one panel stacks Team, Experts and From plugins. After, the rail always shows, Chief of Staff is pinned, and Direct Reports and Sessions are two rail items that each open their own list](figures/sidebar.svg)

Left is today and right is after. Three stacked groups become two lists, and the rail picks which
one you see.

What someone writes to choose a list, in a worker's file:

```diff
 ---
 name: Researcher
 description: Finds facts for the team, in the working folder's files and on the web.
+userSession: as-needed
 ---
```

`ongoing` is *Direct Reports*, `as-needed` is *Sessions* and `none` is neither. In *Hire* and
*Edit* the same choice is a **List** field with the first two.

**Docs:** none in this PR. The release writes the starter page for Workstation's plugins
(`apps/docs/docs/catalog/starters/teammates-plugins.md`, update) from the changeset. The epic's
release issue tells the whole story.

## What stays as it is

- What `userSession` means on the server. It still never refuses a session.
- One conversation for each teammate, until FIX-3168.
- A row in a list: its status, its *you* pill, its unread count and its right-click *Edit*.
- A plugin's own sidebars and pages on the rail.
- The right panel, and the page's address.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `sidebarGroups` (`lib/first-run.ts`): sorts by delegates, then by plugin | **Replaces** with one function of `userSession`, beside `isTeammate` in `lib/roster.ts` |
| `userSession` on a roster entry; *hire* and *edit* already save it | **Builds on.** No server change. A teammate from a file or a plugin is copied by its first edit, as today |
| The `sidebars` slot: a plugin's own list with a rail icon ([FIX-3272 D2](../FIX-3272/DECISIONS.md#d2)) | **Keeps,** for plugins. *Sessions* is a second built-in rail item beside *Direct Reports*, not a fill |
| The built-in sections `workers`, `contributors` and `plugins` | **Removes** `contributors`. **Keeps** the other two in *Direct Reports* |
| FIX-3272 [D2](../FIX-3272/DECISIONS.md#d2): the default sidebar is titled Team and always first | **Supersedes** the title and the place. The default sidebar is *Direct Reports*, first until you move it |
| FIX-3272 [D4](../FIX-3272/DECISIONS.md#d4): no rail with only the default sidebar, nothing pinned to start | **Supersedes** whole ([D3](DECISIONS.md#d3)) |
| FIX-3272 [D1](../FIX-3272/DECISIONS.md#d1): pins are kept in this browser | **Keeps.** The order is kept beside them, in the same store. FIX-3286 makes that store last on the desktop, so the sidebar adds no store of its own |
| FIX-3414 [D1](../FIX-3414/DECISIONS.md#d1): one *From plugins* fold; a plugin can't choose where its teammate sits | **Amends.** The fold is in each list, and the setting picks the list ([D1](DECISIONS.md#d1)) |
| [FIX-3349](../FIX-3349/SPEC.md): "The Hire and Edit forms gain no field" | **Supersedes** that line |

| Adds | Existing piece considered | Why it doesn't fit, or how it's composed |
|---|---|---|
| The rail items' order, in this browser | `useRailPins`, whose list is already in rail order | **Composed.** The same stored list of ids, for the rail's other items |
| Moving a rail item | Settings' list of provider routes (`RouteOrder`), which drags and moves with buttons. `motion`, a dependency, has a list you can reorder | **Extends** the pattern in `RouteOrder`: the browser's own drag, plus a key. An icon rail has no room for its buttons |
| The **List** field in *Hire* and *Edit* | The `workerSettings` slot, for a plugin's part of the form | Built in, as Model is: every teammate has it. It saves on the form's existing path |

| The debt | |
|---|---|
| **Removes** | The delegates guess and *Experts* · the no-rail layout, with its second place for Settings and the fold · the rule that Team is a special first tab |
| **Adds** | None known |
| **Leaves** | The desktop app loses pins and order at each restart until FIX-3286, a separate fix in this stack that lands first or with this · the list called `sessions` holds teammates, not sessions, until FIX-3168 |

**Net: down.** One rule replaces two, and one layout replaces two.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** *If wrong:* we rename the
groups and people still hunt for a teammate, or this waits for sessions it doesn't need.

**[The debt](#whats-already-here-and-the-debt), net down.** The guess, *Experts* and the no-rail
layout go. *If wrong:* someone who liked a window with no rail loses it.

1. **[D1](DECISIONS.md#d1) · A plugin's teammate goes in the list its setting names, under *From
   plugins*.** *If wrong:* a plugin can put its teammate among your direct reports.
2. **[D2](DECISIONS.md#d2) · A new hire starts under *Sessions*, and so do Researcher and Writer.
   Chief of Staff and Plugin Manager are direct reports.** Moving a shipped one, such as Researcher, is an edit: it makes your own copy, and
   later changes to the shipped one don't reach it. *If wrong:* a new user's *Direct Reports* has two
   names in it and looks empty, and filling it costs a copy each.
3. **[D3](DECISIONS.md#d3) · The rail always shows, with Chief of Staff pinned. Pins and the
   other items are two groups, each in your order.** *If wrong:* someone wants a list above a pin
   and can't put it there.

**Open: none.** Number 2 is the one to weigh.

Feature · `workstation` · medium · epic [FIX-3458](https://linear.app/fixpoint-labs/issue/FIX-3458)
