# Decision Log — Example Workstation Plugin

A self-contained Workstation plugin that adds a live architectural & product decision ledger across a worker, tools, shared storage, and all three Workstation UI slots.

## What it adds

- **Worker (`workforce/org/workers/archivist/WORKER.md`)**: **Archivist**, a teammate that inspects the repo, logs architectural/product decisions with context/alternatives/consequences, and keeps decision statuses accurate.
- **Tools & context (`kit/mixin.ts` via `workforce.uses`)**:
  - `recordDecision` — logs a decision (`DEC-001`, …) and optionally marks an older decision superseded
  - `updateDecision` — accepts, rejects, refines, or retags a decision by ID
  - `listDecisions` — filters/searches decisions by status, tag, or query
  - `brief` context preset — injects open proposals and recent accepted decisions into Archivist's turn context
- **Custom UI slots (`kit/index.ts` + `ui/`)**:
  - `workstation.panelTabs` → **Decisions**, a tab on every teammate's right panel that lists every decision as the Tasks tab lists tasks: by status (*Proposed* and *Accepted* open, *Superseded* and *Rejected* folded), each a card that opens it in the sheet beside the panel
  - `workstation.sheets` → **Decision Log** (search, status/tag filters, inline "+ New decision" form, Accept/Reject/Reopen/Delete, Copy ADR Markdown) and **Decision** (one decision, opened from its card in the tab, with the same actions)
- **Settings (`package.json` → `flowState.config`)**: configurable `idPrefix` (default `DEC`) and `defaultAuthor` (default `Team`).

## Pack & import into Workstation

Pack the plugin folder into a `.fsd-plugin` archive:

```bash
pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../examples/plugins/decision-log --out ../../examples/plugins/decision-log
```

Then import `examples/plugins/decision-log/decision-log-1.0.0.fsd-plugin` into Workstation by any route:
- **Workstation Desktop**: drag and drop `decision-log-1.0.0.fsd-plugin` onto the window (or **File → Install Plugin…**).
- **Web UI**: open **Settings → Plugins**, upload `decision-log-1.0.0.fsd-plugin`, approve the file tree, and restart.
- **CLI**: `flow-state add examples/plugins/decision-log/decision-log-1.0.0.fsd-plugin` (pass `--scope user` to install for all folders).

Its tab in the right panel names an icon, which an older Workstation refuses: it won't start with this plugin installed. Update Workstation first.
