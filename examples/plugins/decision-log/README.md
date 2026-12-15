# Decision Log — Example Teammates Plugin

A self-contained Teammates plugin that adds a live architectural & product decision ledger across a worker, tools, shared storage, and all three Teammates UI slots.

## What it adds

- **Worker (`workforce/org/workers/archivist/WORKER.md`)**: **Archivist**, a teammate that inspects the repo, logs architectural/product decisions with context/alternatives/consequences, and keeps decision statuses accurate.
- **Tools & context (`kit/capability.ts` via `workforce.uses`)**:
  - `recordDecision` — logs a decision (`DEC-001`, …) and optionally marks an older decision superseded
  - `updateDecision` — accepts, rejects, refines, or retags a decision by ID
  - `listDecisions` — filters/searches decisions by status, tag, or query
  - `brief` context preset — injects open proposals and recent accepted decisions into Archivist's turn context
- **Custom UI slots (`kit/index.ts` + `ui/`)**:
  - `teammates.tabs` → **Decisions** (`order: 15`, between Team and Contributors): live status counts and latest decisions (collapses to a badge pill in rail mode)
  - `teammates.tabItems` → **Open decision log** and **Review proposed** (with live highlighter badge when proposals await sign-off)
  - `teammates.sheets` → **Decision Log** (search, status/tag filters, inline "+ New decision" form, Accept/Reject/Reopen/Delete, Copy ADR Markdown) and **Proposed Decisions** (focused sign-off queue)
- **Settings (`plugin.json` → `config`)**: configurable `idPrefix` (default `DEC`) and `defaultAuthor` (default `Team`).

## Pack & import into Teammates

Pack the plugin folder into a `.fsd-plugin` archive:

```bash
pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../examples/plugins/decision-log --out ../../examples/plugins/decision-log
```

Then import `examples/plugins/decision-log/decision-log-1.0.0.fsd-plugin` into Teammates by any route:
- **Teammates Desktop**: drag and drop `decision-log-1.0.0.fsd-plugin` onto the window (or **File → Install Plugin…**).
- **Web UI**: open **Settings → Plugins**, upload `decision-log-1.0.0.fsd-plugin`, approve the file tree, and restart.
- **CLI**: `teammates add examples/plugins/decision-log/decision-log-1.0.0.fsd-plugin` (pass `--scope user` to install for all folders).
