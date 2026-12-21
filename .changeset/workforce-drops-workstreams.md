---
"@flow-state-dev/workforce": minor
"@flow-state-dev/shift-manager": minor
---

Workforce no longer has workstreams (FIX-3310). A project keeps its row, the project's members, its brief and repository, its project coordinator and its setup view; nothing opens, leads or reports on a workstream inside it.

- **Removed:** `defineWorkstreamBlocks` and its `openWorkstream`, `updateWorkstream` and `editWorkstream` tools, `listLeads`, the workstream entry collections (`WORKSTREAMS_RESOURCE`, `PRIVATE_WORKSTREAMS_RESOURCE`, `WORKSTREAM_RESOURCES`, `WORKSTREAMS_PATTERN`, `workstreamEntryKey`), `parseWorkstreamEntry`, `projectProgress` and `STALE_AFTER_MS`, `workstreamReportView` and the roster flow's `workstreamReport` view, `workstreamOpenedEntry` and the `onWorkstreamOpened` entry, `WORKSTREAM_STATE_KEY`, `FILING_WORKSTREAM_STATE_KEY` and `WORKSTREAM_DELEGATE_ACTION`. `parseProjectRef` and `projectRef` stay, now from their own module.
- **The project coordinator** reads its linked project with `readProject` (`{ project, visibility }`, no entries or progress) and keeps `setBrief`, `setRepository` and its routines. It no longer starts with a delegate per workstream.
- **A filing that names `target` is refused** `target_unavailable`, naming the target, and nothing is filed. A filing with no `target` is unchanged, and so is a task routed to a session by `targetSessionId`.
- **Stored data is abandoned, not migrated.** Workstream entries already in a store are no longer read, a session's leftover `workstreamId` is ignored, and a saved delegate record with a `target` acts as an ordinary delegate.
- **Shift Manager:** a project has two tabs, Stream and Brief. Board, Workstreams, the sidebar's workstream list under a project and Jump to's Workstreams group are gone. The DevTeam profile opens no workstream at boot, `openLab` drops its `workstreams` option, and the Shift Coordinator's project tools are `createProject`, `setRepository`, `setBrief` and `listProjects`.

Docs: packages/workforce/README.md (Projects: drop workstreams, the removed exports above, `readProject`'s shape, the `target_unavailable` refusal), packages/shift-manager/README.md (the project's two tabs; no Workstreams), and the Workforce projects page in apps/docs (a project has no workstreams).
