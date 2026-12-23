---
"@flow-state-dev/projects": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/core": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/shift-manager": patch
---

Projects move out of Workforce into `@flow-state-dev/projects`, with the tools that run a project's work, and lose the project coordinator and a project's screenshot commands (FIX-3312).

- **Import project names from `@flow-state-dev/projects`.** The project collections (`defineProjectsCollection`, `definePrivateProjectsCollection`, `defineProjectFilesCollection`, `definePrivateProjectFilesCollection`, `PROJECTS_RESOURCE`, `PRIVATE_PROJECTS_RESOURCE`, `PROJECT_FILES_RESOURCE`, `PRIVATE_PROJECT_FILES_RESOURCE`, `projectFilesPrefix`, `NO_PROJECT_ID`) and their schemas (`projectFileSchema`, `projectVisibilitySchema`, `ProjectFile`, `ProjectVisibility`, `ProjectResourceState`); `defineProjectBlocks` and its write schemas (`createProjectInputSchema`, `setBriefInputSchema`, `setBriefOutputSchema`, `setChecksInputSchema`, `setChecksOutputSchema`, `setMcpServersInputSchema`, `setMcpServersOutputSchema`, `setRepositoryInputSchema`, `setRepositoryOutputSchema`, `CreateProjectInput`, `SetBriefInput`, `SetChecksInput`, `SetMcpServersInput`, `SetRepositoryInput`); the reads (`readProject`, `listProjects`, `readProjectInputSchema`, `listProjectsInputSchema`, `listedProjectSchema`, `ReadProjectInput`, `readProjectFilesInputSchema`, `readProjectFilesOutputSchema`, `ReadProjectFilesInput`, `ReadProjectFilesOutput`); `projectTools` and `listedForCodingSchema`; MCP server names (`isMcpServerName`, `checkedMcpServers`); the connector keys (`mcpCredentialsMixin`, `defineMcpCredentialsCollection`, `MCP_CREDENTIALS_RESOURCE`, `MCP_CREDENTIALS_PREFIX`, `mcpCredentialSchema`, `McpCredential`, `mcpCredentialProblem`, `connectorKeyStatuses`); `ProjectRefusedError`, `projectRef` and `parseProjectRef`, `PROJECTS_FLOW`, `PROJECTS_PATTERN` and `CONNECTOR_KEYS_PATH`. Workforce no longer exports them, at any path.
- **A browser component imports them from `@flow-state-dev/projects/browser`**: `projectRef`, `parseProjectRef`, `ProjectAddressRef`, `checkRepositoryView`, `projectsResource`, `privateProjectsResource`, `projectResourceStateSchema`, `PROJECTS_FLOW`, `PROJECTS_PATTERN`, `CONNECTOR_KEYS_PATH` and the `ConnectorKeyStatus` type. `@flow-state-dev/workforce/browser` no longer has them.
- **The run tools move there too**, each taking a `RunProjectLookup` (which project a run is in) as its first argument. Workforce supplies one, `runProjectLookup`. Moved: `projectWorkspace`, `projectWorkspaceMixin` (now a function of the lookup), `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectSourceTools`, `projectSourceMixin` (its options take `lookup`), `PROJECT_MCP_IDLE_MS`, `PROJECT_MCP_MIXIN`, `PROJECT_SOURCE_MIXIN`, `globProjectSourceOutputSchema`, `grepProjectSourceOutputSchema`, `readProjectSourceOutputSchema` and the types `ProjectCheckout`, `ProjectWorkspaceOptions`, `ProjectWorkspaceRefusalReason`, `ProjectMcpServerConfig`, `ProjectMcpServers`, `ProjectMcpToolsOptions`, `ProjectMcpToolsResolver`, `RelayedMcpServer`, `RelayedMcpTool`, `ProjectMcpMixinOptions`, `ProjectChecksResolver` and `ProjectSourceMixinOptions`. New in Projects: `sourceReadTools`, `runProjectOf`, `RunProjectLookup`, `RunProject`, `SourceRead` and `SourceReadWording`. Workforce no longer exports any of them, at any path. It keeps the action that sets a conversation's project: `setWorkProjectAction`, `setWorkProjectTool` and `defineSetWorkProjectBlock`.

  ```ts
  import { projectWorkspace, projectWorkspaceMixin } from "@flow-state-dev/projects";
  import { runProjectLookup } from "@flow-state-dev/workforce";

  const source = projectWorkspace(runProjectLookup, { checkouts });
  const uses = [projectWorkspaceMixin(runProjectLookup)];
  ```

- **The project coordinator is gone.** Workforce no longer exports `projectCoordinatorTools`, `linkedProjectOf`, `projectSetupOutputSchema`, `projectSetupView`, `ProjectSetup`, `ProjectSetupView` or `PROJECT_STATE_KEY`, and Projects has none of them. The `workforce` kit refuses a `projectCoordinator` option by name. No session links to a project any more: `WorkerSessionCriteria` has no `projectId`, and a session created with one does not store it. A session that held the link is abandoned, not migrated. A worker in any conversation works in a project through `setWorkProject`.
- **A project write names its project.** `setBrief`, `setRepository`, `setMcpServers` and `setChecks` (and their input schemas) now require `project`. With no linked project, there is nothing to default to.
- **A project no longer stores screenshot commands.** `setScreenshots`, `createProject`'s `screenshots` input, `projectScreenshots` and `ProjectScreenshotsResolver` are gone. A stored project whose `screenshots` holds commands is refused by name on its read and on a write to it; the empty list every project was created with is dropped. The harness kit's own `screenshots` option is unchanged; with `project: true` it now runs its own `commands`, not the project's.
- **Shift Manager's project page has one tab, Brief.** The Stream tab and devteam's `project-coordinator` worker are gone, and `/p/<id>/stream` opens Brief.
- Stored projects, their files and each user's connector keys stay where they are: nothing is migrated.
- `@flow-state-dev/core/helpers` gains `collectionAt`, `retryOnConflict`, `isAlreadyExists`, `isConcurrentModification` and `isResourceDeleted`.

Docs: catalog/workforce/projects.md, reference/workforce.md, reference/harness-runs.md, catalog/harnesses/index.md, and packages/projects/README.md (a new README, from the names above)
