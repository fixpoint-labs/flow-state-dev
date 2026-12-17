# FIX-3272 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3272 · two sidebars with pins"] --> D1["D1 · pins kept in this browser"]
  I --> D2["D2 · two slots · sidebars and sections"]
  I --> D3["D3 · panels fold, rails stay"]
  I --> D4["D4 · no rail with only the default sidebar"]
  I --> D5["D5 · narrow right side · #6554's drawer, opened from the rail"]
  D1 -.->|"no per-person store in the app kit yet"| X1["pins on the server"]
  D2 -.->|"a new slot field before a plugin asks"| X2["icon field on sidebars"]
  D2 -.->|"Contributors rows hidden behind a click"| X3["Contributors its own sidebar"]
  D2 -.->|"one slot, two meanings"| X5["tabs with a rail flag"]
  D4 -.->|"a rail with one icon on it"| X6["rail always shown"]
  D5 -.->|"two controls and two fold states for one panel"| X7["notch drawer button beside the rail"]
  D3 -.->|"two ways to reach a teammate"| X4["keep the teammate icon strip"]
```

<a name="d1"></a>
## D1 · Pins are yours, kept in this browser

| | |
|---|---|
| **Instead of** | Keeping pins on the server, per person |
| **Because** | Everything else the sidebar remembers (folds, the panel's tab) is kept in the browser today, and the app kit has no per-person store yet; whether per-person settings on a shared server stay is itself open (FIX-3254). A browser key is undone by clearing it |
| **Locks in** | A person on two browsers, or the desktop app and a browser, pins on each. Nothing is pinned to start, so the rail doesn't show for pins until the first one ([D4](#d4)). On the desktop app, every launch serves the page on a new port, so a relaunch loses pins along with every other choice the page keeps (theme, unread, folds). FIX-3286 gives the desktop one address and fixes all of them at once; a server store for pins alone would leave the rest broken |

| Question | Answer |
|---|---|
| **Who owns the value?** | The person, in one browser |
| **Where is it persisted?** | `localStorage` → `teammates.railPins`, a list of worker ids in rail order |
| **Who can change it?** | That person, from a conversation's header |
| **Which apps read it?** | Teammates only |
| **What happens to values that exist today?** | None exist. A pinned teammate that is fired leaves the rail; its id is dropped on the next change |

<a name="d2"></a>
## D2 · Two slots: `sidebars` for a sidebar of its own, `sections` for a part of the default one

| | |
|---|---|
| **Instead of** | One rail icon per `tabs` fill (the first build), a flag on `tabs` that asks for a rail icon, or a new `icon` field on the slot |
| **Because** | Jake, on review: slots drive this, so a plugin can add its own sidebars and tabs, and what we call "tabs" today are sections of the default sidebar, not tabs. A whole sidebar and a part of one are two things, so two slots with one meaning each. Contributors are part of the team: on a sidebar of their own they'd hide behind a click. A slot field before any plugin asks for one is surface we'd have to keep |
| **Locks in** | `tabs` → `sections` and `tabItems` → `sectionItems`, renamed with no alias: neither has shipped. The default sidebar is Teammates' own, always first and titled Team; its sections are fills, the built-ins (`workers`, `contributors`) included. A plugin sidebar's icon is its title's first letter until a later issue adds `icon`. The right panel's tabs become a slot in FIX-3278 |

<a name="d4"></a>
## D4 · No rail while the default sidebar is all there is

| | |
|---|---|
| **Instead of** | Always showing the rail, with the first teammate pinned so it is never empty (the first build) |
| **Because** | Jake, on review: don't show the left rail if there is only one thing to show. A rail with one icon on it is chrome that picks nothing |
| **Locks in** | The rail shows when there is a plugin sidebar or a pin. It also shows while the list panel is folded or the window is narrow, as the way back into the panel. Without it, Settings and the fold sit in the panel's header. Nothing is pinned by default, so pinning the first teammate brings the rail |

<a name="d5"></a>
## D5 · On a narrow window, the right panel is #6554's drawer, opened from its rail

| | |
|---|---|
| **Instead of** | Leaving FIX-3260 alone: #6554 opens the right panel as a drawer from a notch `aside` button below 1280px, while this spec gives the panel a rail that folds it |
| **Because** | Both merged, a narrow window would have a notch button and a rail doing one job, and two fold states for one panel (the drawer's, reset at 1280px, and the rail's, remembered). Raised on the spec PR by the FSD Architect. Mirroring the left side keeps one rule: the rail stays, and a narrow panel lies over the conversation |
| **Locks in** | Below 1280px the right rail stays and the panel opens over the conversation as #6554's drawer (no column, a backdrop, Escape closes it), from the rail. The notch `aside` button and #6554's resetting drawer state go; the rail's fold is the one fold. #6554 lands first as the phone fix; this build composes on it once it is on `main` |

<a name="d3"></a>
## D3 · The panels fold, the rails never do

| | |
|---|---|
| **Instead of** | Keeping today's collapse into a strip of every teammate's icon |
| **Because** | With pins, the rail holds what you reach for; a strip of everyone is a second way to reach a teammate. The right panel folds by clicking its open tab, as in the prototype |
| **Locks in** | Someone who used the icon strip pins the teammates they want instead. On a narrow window the list panel starts folded and opens over the conversation |

## Decided, not asked

- **Keys:** ⌥0 opens the first pin; ⌥1–⌥9 open the sidebars in rail order. Matched on the key's code, so macOS's ⌥-characters don't break it. Alt+↑/↓ still step through the team.
- **Pin control:** a Pin / Unpin button in the conversation notch's actions. Pinning to a panel is FIX-3279.
- **Attention never unmounts:** every sidebar's rows stay mounted under a `hidden` wrapper, which doesn't unmount (a section's frame `hidden`, used only for an empty Contributors, still does), so the page title and notifications keep counting. Team's rail icon or a pin shows the *needs you* dot when something it holds waits on you.
- **Remembered:** the open sidebar (`teammates.openSidebar`), the list panel's fold (today's `teammates.sidebar`, same values: a saved `"collapsed"`, which meant the icon strip, now means folded to the rail), and the right panel's fold (`teammates.panelFolded`), all per browser.
- **Labels kept:** the list panel stays `nav` "Workers" with one `button[data-worker]` per teammate; the rail is its own `nav` "Rail", and a pin is `data-rail-pin`, so a teammate is never two matches in "Workers". The right rail stays `tablist` "Panel", now vertical.
- **The Pin button** sits on the notch's own row, not in its opened actions, so it is one click.
- **A section's or sidebar's body gets no props.** `collapsed` (`TeammatesTabProps`) is retired: a body is never drawn while the panel is folded. A plugin that wants a badge on its rail icon is FIX-3278's.
- **A plugin sidebar's frame:** Teammates draws its title above its body; the panel's foot (Hire, Notify) stays under every sidebar.
- **Names follow the slots:** `SidebarTabs` → `SidebarSections`, the built-in bodies `WorkersSection` / `ContributorsSection`, the example plugin's `decisions-section.tsx`, and the goal `a-plugin-tab-in-teammates` → `a-plugin-section-in-teammates`.
- **The logo** is the brand mark only; opening the Team directory from it is FIX-3276.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Panel pins now (a *Pinned* group at the top of Team) | No panel in today's app needs one: the Team list is short. Lands with Workstreams (FIX-3279) |
| A pin menu (*rail* or *panel*) | One target today, so a toggle button. The menu comes with panel pins |
| Pins in the page's address | A pin is a preference, not what's open |
| Pins on the server, per person, now | Fixes pins alone on the desktop; every other kept choice would still reset on relaunch. The desktop's one address (FIX-3286) fixes them all |

## Analysis

2026-12-16, read against `main` at 8d03f4083. **Right approach.** Reuse: composes the browser-kept pattern and the existing slot machinery; the new `sidebars` slot is filled and drawn by the path `sections` is (see *Builds on / Adds*). Other shapes: a server-kept pin was weighed and deferred (D1). New since: FIX-3179's slots, which this keeps whole. Should it exist: yes, it is the frame the rest of FIX-3271 lands in.

## How it got here

- 2026-12-16 · drafted from the Full prototype page; Jake pre-approved the epic's specs, pending one round of bot review.
- 2026-12-16 · Codex round 1: the desktop serves a new port each launch, so browser-kept pins reset on relaunch. D1 kept; its cost restated and filed as FIX-3286, which covers every kept choice. The build settled the rail as its own `nav` and retired the tab body's `collapsed` prop.
- 2026-12-16 · Jake, on review: slots drive the Workstation; today's "tabs" are sections of the default sidebar; no rail with only one thing to show. D2 rewritten (two slots, `sidebars` new, `tabs` renamed `sections`), D4 added, the default pin dropped from D1.
- 2026-12-16 · Second bot round: the FSD Architect asked the right side's narrow rule to compose with #6554 (D5 added). Greptile asked the goal to prove both folds survive a reload (`a:folds-kept` added; attention while hidden is the unit suite's dot test). Cursor's clarifications folded into *Decided, not asked*; its performance escape hatch (unmount hidden lists, derive dots from attention) noted for when profiling asks.

## Notes from review

- Codex (P2): "Give desktop pins persistence across app launches." Folded into D1's *Locks in*; fix filed as FIX-3286. [thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6548#discussion_r4939563651)
