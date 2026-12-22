---
"@flow-state-dev/projects": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/shift-manager": patch
---

Projects lose the project coordinator and a project's screenshot commands, and gain the tools that run a project's work (FIX-3312).

- **The project coordinator is gone.** `@flow-state-dev/projects` no longer exports `projectCoordinatorTools`, `linkedProjectOf`, `projectSetupOutputSchema`, `ProjectSetup`, `ProjectSetupView` or `PROJECT_STATE_KEY`, and `@flow-state-dev/projects/browser` no longer exports `projectSetupView`, `PROJECT_STATE_KEY`, `ProjectSetup` or `ProjectSetupView`. `createWorkerInstallation` and the `workforce` kit refuse a `projectCoordinator` option by name. No session links to a project any more: `WorkerSessionCriteria` has no `projectId`, and a session created with one does not store it. A session that held the link is abandoned, not migrated. A worker in any conversation works in a project through `setWorkProject`.
- **A project write names its project.** `setBrief`, `setRepository`, `setMcpServers` and `setChecks` (and their input schemas) now require `project`. With no linked project, there is nothing to default to.
- **A project no longer stores screenshot commands.** `setScreenshots` and `createProject`'s `screenshots` input are gone, and `projectScreenshots` and `ProjectScreenshotsResolver` are no longer exported from Workforce. A stored project whose `screenshots` holds commands is refused by name on its read and on a write to it; the empty list every project was created with is dropped. The harness kit's own `screenshots` option is unchanged; with `project: true` it now runs its own `commands`, not the project's.
- **The run tools move from `@flow-state-dev/workforce` to `@flow-state-dev/projects`**, each taking a `RunProjectLookup` (which project a run is in) as its first argument. Workforce supplies one, `runProjectLookup`. Moved: `projectWorkspace`, `projectWorkspaceMixin` (now a function of the lookup), `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectSourceTools`, `projectSourceMixin` (its options take `lookup`), `sourceReadTools`, `PROJECT_MCP_IDLE_MS`, `PROJECT_MCP_MIXIN`, `PROJECT_SOURCE_MIXIN`, `globProjectSourceOutputSchema`, `grepProjectSourceOutputSchema`, `readProjectSourceOutputSchema` and the types `ProjectCheckout`, `ProjectWorkspaceOptions`, `ProjectWorkspaceRefusalReason`, `ProjectMcpServerConfig`, `ProjectMcpServers`, `ProjectMcpToolsOptions`, `ProjectMcpToolsResolver`, `RelayedMcpServer`, `RelayedMcpTool`, `ProjectMcpMixinOptions`, `ProjectChecksResolver` and `ProjectSourceMixinOptions`. New in Projects: `runProjectOf`, `RunProjectLookup`, `RunProject`, `SourceRead` and `SourceReadWording`. Workforce no longer exports any of them, at any path.

  ```ts
  import { projectWorkspace, projectWorkspaceMixin } from "@flow-state-dev/projects";
  import { runProjectLookup } from "@flow-state-dev/workforce";

  const source = projectWorkspace(runProjectLookup, { checkouts });
  const uses = [projectWorkspaceMixin(runProjectLookup)];
  ```

- **Shift Manager's project page has one tab, Brief.** The Stream tab and devteam's `project-coordinator` worker are gone, and `/p/<id>/stream` opens Brief.

Docs: catalog/workforce/projects.md, reference/workforce.md, reference/harness-runs.md, catalog/harnesses/index.md, and packages/projects/README.md (the run tools and the lookup, from the names above; the coordinator and screenshot commands out)
