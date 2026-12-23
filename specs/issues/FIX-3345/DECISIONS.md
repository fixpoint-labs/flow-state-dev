# FIX-3345 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. Every choice below can still be changed: nothing is released.

| | Chosen | Instead of | It comes down to |
|---|---|---|---|
| **D1** | A `pages` slot, which a sidebar may name | A sidebar with a page inside it | Which plugins need no list |
| **D2** | One `item` in the address | The plugin's own query string | What Back and a reload can promise |
| **D3** | An icon by name | An icon file | What can run in the page |

<a name="d1"></a>
## D1 · A page is its own slot, and a sidebar may name one

| | |
|---|---|
| **Instead of** | One slot whose fill has both a list and a page |
| **Because** | Some screens are only a page (a workspace, a report), some are only a list (sessions), and most are both. Two slots with `opens` between them give all three. A sidebar and the page it opens share one tab, so the person sees one thing |
| **Locks in** | `teammates.slots.pages`; `opens` on a sidebar; `rail: false` for a page only other screens open |

**What would change my mind:** nearly every plugin turns out to need both, always as a pair.

<a name="d2"></a>
## D2 · The address holds one short `item`

| | |
|---|---|
| **Instead of** | Letting a page write any query string |
| **Because** | A sheet already takes one `item`, so the same component can be a sheet or a page. With one value, Teammates can promise Back, reload and links without the plugin's help |
| **Locks in** | `openPage(key, item?)`, and `?page=<key>&item=<id>`. The address itself stays private to Teammates |

**What would change my mind:** several plugins ask for a shareable filter or a second open thing.

<a name="d3"></a>
## D3 · Icons are names from a fixed set

| | |
|---|---|
| **Instead of** | An image file per tab |
| **Because** | A name can't run code or load anything, every tab matches the page in light and dark, and a wrong name is refused at the start with the right ones listed. FIX-3368 covers a plugin's own logo, where the plugin is listed |
| **Locks in** | 47 names, taken from the icon set Teammates already uses |

**What would change my mind:** plugins people pay for want their own mark on the rail.

## Decided, not asked

- **A page replaces the conversation, and the teammate's panel goes with it.** The panel is about
  the teammate. The page needs the width.
- **Another item doesn't rebuild the page.** Opening anything else does. A draft belongs in a record.
- **`waiting` is a view's name.** Teammates reads it as it reads everything else, so the count is
  live and works before the page was ever opened. A view that can't be read is reported on the
  console and draws nothing. It is read again every 10 seconds while the page is in front, because
  what waits can depend on the time or on files, which change nothing in the store. So the view has
  to be cheap.
- **A page's own sidebar comes with it**, by a link or Back as by its tab. Another one picked after
  that stays.
- **Picking a tab whose sidebar and page are both open folds the list.** Team's tab does the same.
- **On a narrow window, opening something from the list closes the list.** It lies over the page.
- **A kit can ask whether a slot exists.** Filling a slot nothing declares is refused, so a plugin
  for both an older and a newer Teammates had no way to be both. `contributes` is now handed
  `hasSlot(key)`. It is the kit system's, not Teammates': it answers for any kit's slots. A version
  of the framework without it hands nothing, which a plugin reads as no.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Give a sheet a full-width mode | It would still cover what it was opened from and be missing from the address |
| Let a sidebar open a sheet | The owner ruled it out in FIX-3345 |
| A setter for the count | It needs the page drawn, or a second always-drawn fill, to say a number |
| A bar of the page's own, with room for buttons | No plugin asked. The page can draw its own under the title |
