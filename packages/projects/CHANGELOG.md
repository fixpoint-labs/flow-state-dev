# @flow-state-dev/projects

## 0.1.1

### Patch Changes

- Updated dependencies [d68c099]
- Updated dependencies [141389c]
- Updated dependencies [74af4a9]
- Updated dependencies [b63f512]
- Updated dependencies [51fadb2]
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/engine@0.8.1
  - @flow-state-dev/workspace@0.7.1
  - @flow-state-dev/client@0.7.2
  - @flow-state-dev/tools@0.5.1

## 0.1.0

### Minor Changes

- 2b83ae3: Projects move out of Workforce into `@flow-state-dev/projects` (FIX-3312).

  - **Import project names from `@flow-state-dev/projects`.** The project collections (`defineProjectsCollection`, `definePrivateProjectsCollection`, `defineProjectFilesCollection`, `definePrivateProjectFilesCollection`, `PROJECTS_RESOURCE`, `PRIVATE_PROJECTS_RESOURCE`, `PROJECT_FILES_RESOURCE`, `PRIVATE_PROJECT_FILES_RESOURCE`, `projectFilesPrefix`, `NO_PROJECT_ID`) and their schemas (`projectFileSchema`, `projectVisibilitySchema`, `ProjectFile`, `ProjectVisibility`, `ProjectResourceState`); `defineProjectBlocks` and its write schemas (`createProjectInputSchema`, `setBriefInputSchema`, `setBriefOutputSchema`, `setChecksInputSchema`, `setChecksOutputSchema`, `setMcpServersInputSchema`, `setMcpServersOutputSchema`, `setRepositoryInputSchema`, `setRepositoryOutputSchema`, `CreateProjectInput`, `SetBriefInput`, `SetChecksInput`, `SetMcpServersInput`, `SetRepositoryInput`); the reads (`readProject`, `listProjects`, `readProjectInputSchema`, `listProjectsInputSchema`, `listedProjectSchema`, `ReadProjectInput`, `readProjectFilesInputSchema`, `readProjectFilesOutputSchema`, `ReadProjectFilesInput`, `ReadProjectFilesOutput`); `projectTools` and `listedForCodingSchema`; MCP server names (`isMcpServerName`, `checkedMcpServers`); the connector keys (`mcpCredentialsMixin`, `defineMcpCredentialsCollection`, `MCP_CREDENTIALS_RESOURCE`, `MCP_CREDENTIALS_PREFIX`, `mcpCredentialSchema`, `McpCredential`, `mcpCredentialProblem`, `connectorKeyStatuses`); `ProjectRefusedError`, `projectRef` and `parseProjectRef`, `linkedProjectOf`, `projectCoordinatorTools`, `PROJECTS_FLOW`, `PROJECTS_PATTERN`, `CONNECTOR_KEYS_PATH` and `PROJECT_STATE_KEY`. Workforce no longer exports them, at any path.
  - **A browser component imports them from `@flow-state-dev/projects/browser`**: `projectRef`, `parseProjectRef`, `ProjectAddressRef`, `checkRepositoryView`, `projectSetupView`, `projectsResource`, `privateProjectsResource`, `projectResourceStateSchema`, the keys above and the `ProjectSetup` and `ConnectorKeyStatus` types. `@flow-state-dev/workforce/browser` no longer has them.
  - **What runs a project's work stays in Workforce**, with the same names: `projectWorkspace`, `projectWorkspaceMixin`, `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectScreenshots`, `projectSourceMixin`, `projectSourceTools`, `setWorkProjectAction`, `setWorkProjectTool` and `defineSetWorkProjectBlock`.
  - Stored projects, their files and each user's keys keep their keys and shapes: nothing is migrated.
  - `@flow-state-dev/core/helpers` gains `collectionAt`, `retryOnConflict`, `isAlreadyExists`, `isConcurrentModification` and `isResourceDeleted`, which both packages read.

  Docs: catalog/workforce/projects.md, and packages/projects/README.md (a new README, from the names above)

- 5e0d0d2: Projects lose the project coordinator and a project's screenshot commands, and gain the tools that run a project's work (FIX-3312).

  - **The project coordinator is gone.** `@flow-state-dev/projects` no longer exports `projectCoordinatorTools`, `linkedProjectOf`, `projectSetupOutputSchema`, `ProjectSetup`, `ProjectSetupView` or `PROJECT_STATE_KEY`, and `@flow-state-dev/projects/browser` no longer exports `projectSetupView`, `PROJECT_STATE_KEY`, `ProjectSetup` or `ProjectSetupView`. `createWorkerInstallation` and the `workforce` kit refuse a `projectCoordinator` option by name. No session links to a project any more: `WorkerSessionCriteria` has no `projectId`, and a session created with one does not store it. A session that held the link is abandoned, not migrated. A worker in any conversation works in a project through `setWorkProject`.
  - **A project write names its project.** `setBrief`, `setRepository`, `setMcpServers` and `setChecks` (and their input schemas) now require `project`. With no linked project, there is nothing to default to.
  - **A project no longer stores screenshot commands.** `setScreenshots` and `createProject`'s `screenshots` input are gone, and `projectScreenshots` and `ProjectScreenshotsResolver` are no longer exported from Workforce. A stored project whose `screenshots` holds commands is refused by name on its read and on a write to it; the empty list every project was created with is dropped. The harness kit's own `screenshots` option is unchanged; with `project: true` it now runs its own `commands`, not the project's.
  - **The run tools move from `@flow-state-dev/workforce` to `@flow-state-dev/projects`**, each taking a `RunProjectLookup` (which project a run is in) as its first argument. Workforce supplies one, `runProjectLookup`. Moved: `projectWorkspace`, `projectWorkspaceMixin` (now a function of the lookup), `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectSourceTools`, `projectSourceMixin` (its options take `lookup`), `sourceReadTools`, `PROJECT_MCP_IDLE_MS`, `PROJECT_MCP_MIXIN`, `PROJECT_SOURCE_MIXIN`, `globProjectSourceOutputSchema`, `grepProjectSourceOutputSchema`, `readProjectSourceOutputSchema` and the types `ProjectCheckout`, `ProjectWorkspaceOptions`, `ProjectWorkspaceRefusalReason`, `ProjectMcpServerConfig`, `ProjectMcpServers`, `ProjectMcpToolsOptions`, `ProjectMcpToolsResolver`, `RelayedMcpServer`, `RelayedMcpTool`, `ProjectMcpMixinOptions`, `ProjectChecksResolver` and `ProjectSourceMixinOptions`. New in Projects: `runProjectOf`, `RunProjectLookup`, `RunProject`, `SourceRead` and `SourceReadWording`. Workforce no longer exports any of them, at any path.

    ```ts
    import {
      projectWorkspace,
      projectWorkspaceMixin,
    } from "@flow-state-dev/projects";
    import { runProjectLookup } from "@flow-state-dev/workforce";

    const source = projectWorkspace(runProjectLookup, { checkouts });
    const uses = [projectWorkspaceMixin(runProjectLookup)];
    ```

  - **Shift Manager's project page has one tab, Brief.** The Stream tab and devteam's `project-coordinator` worker are gone, and `/p/<id>/stream` opens Brief.

  Docs: catalog/workforce/projects.md, reference/workforce.md, reference/harness-runs.md, catalog/harnesses/index.md, and packages/projects/README.md (the run tools and the lookup, from the names above; the coordinator and screenshot commands out)

### Patch Changes

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [57c5dfa]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [0a38494]
- Updated dependencies [cd6ac04]
- Updated dependencies [e3bdb68]
- Updated dependencies [0f58984]
- Updated dependencies [2b83ae3]
- Updated dependencies [09f5364]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [f2f4217]
- Updated dependencies [7b69b87]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [dda56eb]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/tools@0.5.0
  - @flow-state-dev/workspace@0.7.0
