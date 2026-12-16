# FIX-3272 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3272 · two sidebars with pins"] --> D1["D1 · pins kept in this browser"]
  I --> D2["D2 · Team one rail tab · plugin tabs one icon each"]
  I --> D3["D3 · panels fold, rails stay"]
  D1 -.->|"no per-person store in the app kit yet"| X1["pins on the server"]
  D2 -.->|"a new slot field before a plugin asks"| X2["icon field on tabs"]
  D2 -.->|"Contributors rows hidden behind a click"| X3["Contributors its own rail tab"]
  D3 -.->|"two ways to reach a teammate"| X4["keep the teammate icon strip"]
```

<a name="d1"></a>
## D1 · Pins are yours, kept in this browser

| | |
|---|---|
| **Instead of** | Keeping pins on the server, per person |
| **Because** | Everything else the sidebar remembers (folds, the panel's tab) is kept in the browser today, and the app kit has no per-person store yet; whether per-person settings on a shared server stay is itself open (FIX-3254). A browser key is undone by clearing it |
| **Locks in** | A person on two browsers, or the desktop app and a browser, pins on each. The default pin (the team list's first teammate) shows until they change pins. On the desktop app, every launch serves the page on a new port, so a relaunch loses pins along with every other choice the page keeps (theme, unread, folds). FIX-3286 gives the desktop one address and fixes all of them at once; a server store for pins alone would leave the rest broken |

| Question | Answer |
|---|---|
| **Who owns the value?** | The person, in one browser |
| **Where is it persisted?** | `localStorage` → `teammates.railPins`, a list of worker ids in rail order |
| **Who can change it?** | That person, from a conversation's header |
| **Which apps read it?** | Teammates only |
| **What happens to values that exist today?** | None exist. A pinned teammate that is fired leaves the rail; its id is dropped on the next change |

<a name="d2"></a>
## D2 · Team is one rail tab; each plugin tab is its own rail icon

| | |
|---|---|
| **Instead of** | One rail icon per `tabs` fill, Contributors included, or a new `icon` field on the slot |
| **Because** | The prototype's standard tabs are Flow State's own and plugin tabs sit below a divider. Contributors are part of the team: on a tab of their own they'd hide behind a click, and every goal and test that clicks a contributor's row in the team list would need one. A slot field before any plugin asks for one is surface we'd have to keep |
| **Locks in** | The built-in fills (`workers`, `contributors`) share the Team rail tab, so a withheld one just leaves it. A plugin tab's icon is its title's first letter until a later issue adds `icon` |

<a name="d3"></a>
## D3 · The panels fold, the rails never do

| | |
|---|---|
| **Instead of** | Keeping today's collapse into a strip of every teammate's icon |
| **Because** | With pins, the rail holds what you reach for; a strip of everyone is a second way to reach a teammate. The right panel folds by clicking its open tab, as in the prototype |
| **Locks in** | Someone who used the icon strip pins the teammates they want instead. On a narrow window the list panel starts folded and opens over the conversation |

## Decided, not asked

- **Keys:** ⌥0 opens the first pin; ⌥1–⌥9 open the rail's tabs in order. Matched on the key's code, so macOS's ⌥-characters don't break it. Alt+↑/↓ still step through the team.
- **Pin control:** a Pin / Unpin button in the conversation notch's actions. Pinning to a panel is FIX-3279.
- **Attention never unmounts:** every tab's rows stay mounted, hidden, so the tab title and notifications keep counting. A rail tab or pin shows the *needs you* dot when something it holds waits on you.
- **Remembered:** the open rail tab (`teammates.railTab`), the list panel's fold (today's `teammates.sidebar`), and the right panel's fold (`teammates.panelFolded`), all per browser.
- **Labels kept:** the list panel stays `nav` "Workers" with one `button[data-worker]` per teammate; the rail is its own `nav` "Rail", and a pin is `data-rail-pin`, so a teammate is never two matches in "Workers". The right rail stays `tablist` "Panel", now vertical.
- **The Pin button** sits on the notch's own row, not in its opened actions, so it is one click.
- **A tab's body gets no props.** `collapsed` (`TeammatesTabProps`) is retired: a body is never drawn while the panel is folded. A plugin that wants a badge on its rail icon is FIX-3278's.
- **The logo** is the brand mark only; opening the Team directory from it is FIX-3276.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Panel pins now (a *Pinned* group at the top of Team) | No panel in today's app needs one: the Team list is short. Lands with Workstreams (FIX-3279) |
| A pin menu (*rail* or *panel*) | One target today, so a toggle button. The menu comes with panel pins |
| Pins in the page's address | A pin is a preference, not what's open |
| Pins on the server, per person, now | Fixes pins alone on the desktop; every other kept choice would still reset on relaunch. The desktop's one address (FIX-3286) fixes them all |

## Analysis

2026-12-16, read against `main` at 8d03f4083. **Right approach.** Reuse: composes the browser-kept pattern and the existing tab fills (see *Builds on / Adds*). Other shapes: a server-kept pin was weighed and deferred (D1). New since: FIX-3179's slots, which this keeps whole. Should it exist: yes, it is the frame the rest of FIX-3271 lands in.

## How it got here

- 2026-12-16 · drafted from the Full prototype page; Jake pre-approved the epic's specs, pending one round of bot review.
- 2026-12-16 · Codex round 1: the desktop serves a new port each launch, so browser-kept pins reset on relaunch. D1 kept; its cost restated and filed as FIX-3286, which covers every kept choice. The build settled the rail as its own `nav` and retired the tab body's `collapsed` prop.

## Notes from review

- Codex (P2): "Give desktop pins persistence across app launches." Folded into D1's *Locks in*; fix filed as FIX-3286. [thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6548#discussion_r4939563651)
