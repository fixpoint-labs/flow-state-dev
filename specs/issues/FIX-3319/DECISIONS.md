# FIX-3319 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3319 · plugin tabs in the right panel"] --> D1["D1 · one panelTabs slot · every teammate"]
  I --> D2["D2 · a tab gets the teammate and openSheet"]
  I --> D3["D3 · the decision log moves to the panel"]
  D1 -.->|"a list field a slot can't carry yet, and no plugin needs it"| X1["a workers field"]
  D1 -.->|"one slot, two places"| X2["sections with a right-side flag"]
  D2 -.->|"a tab can't tell whose panel it is in"| X3["no props"]
  D3 -.->|"the same log in two places"| X4["keep the left section too"]
```

<a name="d1"></a>
## D1 · One `panelTabs` slot, drawn for every teammate, after the built-in tabs

| | |
|---|---|
| **Instead of** | FIX-3278's framing, a tab per worker type (a `workers` field naming which teammates get it), or `sections` with a flag that draws it on the right |
| **Because** | The plugin that asks for a tab, the decision log, is team-wide. A slot fill's fields are single values today (`string`, `number`, `boolean`), so a list of worker types needs a new kind of field, and no plugin asks for it yet. A tab and a left-sidebar section are two places, so two slots, as FIX-3272 D2 decided for sidebars and sections |
| **Locks in** | `panelTabs`, keyed, `{ title, order?, entry }`. Plugin tabs come after *Tasks*, *Pull requests* and *Routines*, by `order`, then install order. A key that is a built-in tab's (`tasks`, `pull-requests`, `routines`) is not drawn. The icon is the title's first letter. A plugin tab always shows, so with one installed the panel's rail always shows. A worker-type filter, an `icon` and a count are later fields, FIX-3278's |

<a name="d2"></a>
## D2 · A tab's fill gets the open teammate and `openSheet`

| | |
|---|---|
| **Instead of** | Drawing the fill with no props, as a sidebar section is |
| **Because** | The panel is always a teammate's, so a tab can narrow to that teammate (its tasks, its decisions) only if it is told which one. The decision log's tab opens its full ledger, which is a sheet, and a section item's `opens` field only fits one button per item |
| **Locks in** | Props `{ workerId: string; sessionId: string; openSheet: (key: string) => void }`, exported as a type from the kit, as `TeammatesTabProps` was. `openSheet` opens the same popup a section item opens; a key no sheet has shows the popup's existing *No sheet* message |

<a name="d3"></a>
## D3 · The decision log moves to the panel completely; its sheets stay

| | |
|---|---|
| **Instead of** | Keeping the *Decisions* section on the left and adding a tab beside it |
| **Because** | Jake asked to move it, not copy it. The same counts in two places is two things to keep true. The sheets are the full-screen views (search, filters, the sign-off queue) and the tab is too narrow for them |
| **Locks in** | The example fills `panelTabs` → `decisions` and `sheets`, and no longer fills `sections` or `sectionItems`. The tab body shows the status counts, the latest decisions and *Open decision log* / *Review proposed*, which open the two sheets |

## Decided, not asked

- The hover card's line for a plugin tab is *A plugin's tab*: the slot has no `hint` field, and one isn't added for one line.
- `usePanelTab` keeps any string. A kept key whose tab is gone falls back to the first visible tab, as a hidden built-in tab does today.

## Notes from review

None yet.
