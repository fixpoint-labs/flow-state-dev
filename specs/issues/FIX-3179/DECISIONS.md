# FIX-3179 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3179"] --> D1["D1 · three slots · tabs, tabItems, sheets"]
  D1 -.->|"rejected · each plugin draws its own frame"| X1["one screens slot"]
  I --> D2["D2 · built-in tabs are fills"]
  D2 -.->|"rejected · an app can't drop a built-in"| X2["built-ins hand-drawn, fills appended"]
  D2 -.->|"rejected · the engine refuses a kit filling its own slot"| X3["the teammates kit fills its own slots"]
```

<a name="d1"></a>
## D1 · Teammates exposes three narrow slots: `tabs`, `tabItems` and `sheets`

| | |
|---|---|
| **Instead of** | One `screens` slot taking any component, placed wherever Teammates draws it |
| **Because** | Teammates draws the frame (title, collapse, its remembered open state) and a fill draws only its body, so a plugin's tab looks like the others. An item names the sheet it opens, and the sheet opens as a task does today |
| **Locks in** | `teammates.slots.tabs` (keyed by tab id: `title`, `order`, `entry`), `tabItems` (keyed `<tab>/<item>`: `entry`, optional `opens`), `sheets` (keyed by sheet id: `entry`). A place that is none of the three is a Teammates change. A left nav and a palette join later as slots of their own |

![D1, what a plugin can add to Teammates' screen: three slots, chosen, beside one screens slot. Decides it: a plugin's tab looks like the built-ins because Teammates draws the frame. Price: a place that is not a tab, item or sheet needs a new slot](figures/d1-three-slots.svg)

It comes down to a plugin's tab beside the built-ins: Teammates draws the frame, so it matches.

**What would change my mind:** plugins repeatedly asking for places that are none of the three.

<a name="d2"></a>
## D2 · Teammates' own tabs are fills of the same slots, from a second kit, `teammatesSidebar`

| | |
|---|---|
| **Instead of** | Built-in tabs drawn by hand, with plugin fills appended after them |
| **Because** | An app built on Teammates withholds a tab it doesn't want with the kit's ordinary `without`, and orders tabs by `order` alone. One path draws every tab, so a plugin's tab can't drift from a built-in's. Only a kit that requires the owner can fill its slots (`engine/src/flowstate/kits.ts`), so the built-ins come from `teammatesSidebar`, which requires `teammates`, not from `teammates` itself |
| **Locks in** | The built-in keys are public names (`workers`, `pull-requests`, `running`, …, fixed by the implementer from today's sections). Every built-in section moves into a fill built through `bundleEntry`, listed by the view and drawn by `UiSlot`, like any plugin's. Withholding is `teammatesSidebar().without(...)` |

![D2, whether Teammates' own tabs are fills: yes, as a teammatesSidebar kit's fills, chosen, beside built-ins hand-drawn. Decides it: an app hides a built-in with teammatesSidebar's without. Price: every built-in tab moves into a bundled fill](figures/d2-built-ins.svg)

It comes down to an app hiding a built-in tab: with a second kit's fills, it's one `without`.

**What would change my mind:** no app ever withholding a built-in; then the move is ceremony.

## Decided, not asked

- **The `teammates` kit is declared by whichever of FIX-3169 and FIX-3179 merges first; the
  second PR should expect a rebase on that declaration.** FIX-3169 owns its `config`; this issue
  owns its slots and the `teammatesSidebar` kit. Amends the epic's
  seam row ([Epic amendments](../../epics/FIX-3165/DECISIONS.md#coordination-seams)): the epic
  said FIX-3169 declares it, which would block this issue on another epic's child.
- **Every tab has a body.** The `tabs` slot's value requires `entry`, so a listed tab is drawn
  with or without items. A `tabItems` fill whose tab is withheld is dropped and logged until
  FIX-3171's install report lands (review N6), never drawn elsewhere.
- **The slot values carry fields of their own.** `@flow-state-dev/app/kit` gained
  `uiSlotValueWith(shape)`: a UI slot value with string, number or boolean fields beside `entry`
  (`tabs` adds `title` and `order`; `tabItems` adds `opens`). The fills view lists them on each
  fill as `fields`, so the page orders tabs by `order`. `@flow-state-dev/app/react` exports
  `UiFill`, one fill in its own error boundary, for a page that lays out its fills itself.
- **Contributors' remembered fold moved** from the `delegates` key to `contributors`, inside
  `teammates.sidebarSections`, because a tab's frame is keyed by its tab id. No dual read: a
  fold saved under the old key is no longer read (BP-034).
- **#6285's teammate-panel tabs** become `tabItems` fills of the `workers` tab.

## Considered and dropped

| Alternative | Why not |
|---|---|
| #6285's `panelTabs` and `pages` | A Teammates-only API beside the kit's slots (epic D4) |
| A generic region slot (`region: "sidebar"`) | Gives up the frame D1 is for |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach, with a change:**
the set review found the kit declaration ordering (folded above). Reuse: every slot composes
FIX-3178's value; the built-ins reuse today's sections.

## How it got here

- **Draft** — framed as the sidebar drawn from three slots that Teammates fills first.
- **Set review** — the kit declaration became "whoever merges first", with an epic amendment.
- **Round 1** — the built-ins moved to a `teammatesSidebar` kit built through `bundleEntry`: the
  engine refuses a kit filling its own slots, and one draw path is D2's point (review A3).
- **Amendment, 2026-12-12** — recorded what #6376 shipped: `uiSlotValueWith` and listed `fields`,
  the `UiFill` export, the fold's new storage key; the empty-tab rule reworded to the schema.
