---
"@flow-state-dev/projects": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/core": patch
---

Projects move out of Workforce into `@flow-state-dev/projects` (FIX-3312).

- **Import project names from `@flow-state-dev/projects`.** The project collections (`defineProjectsCollection`, `definePrivateProjectsCollection`, `defineProjectFilesCollection`, `definePrivateProjectFilesCollection`, `PROJECTS_RESOURCE`, `PRIVATE_PROJECTS_RESOURCE`, `PROJECT_FILES_RESOURCE`, `PRIVATE_PROJECT_FILES_RESOURCE`, `projectFilesPrefix`, `NO_PROJECT_ID`) and their schemas (`projectFileSchema`, `projectVisibilitySchema`, `ProjectFile`, `ProjectVisibility`, `ProjectResourceState`); `defineProjectBlocks` and its write schemas (`createProjectInputSchema`, `setBriefInputSchema`, `setBriefOutputSchema`, `setChecksInputSchema`, `setChecksOutputSchema`, `setMcpServersInputSchema`, `setMcpServersOutputSchema`, `setRepositoryInputSchema`, `setRepositoryOutputSchema`, `CreateProjectInput`, `SetBriefInput`, `SetChecksInput`, `SetMcpServersInput`, `SetRepositoryInput`); the reads (`readProject`, `listProjects`, `readProjectInputSchema`, `listProjectsInputSchema`, `listedProjectSchema`, `ReadProjectInput`, `readProjectFilesInputSchema`, `readProjectFilesOutputSchema`, `ReadProjectFilesInput`, `ReadProjectFilesOutput`); `projectTools` and `listedForCodingSchema`; MCP server names (`isMcpServerName`, `checkedMcpServers`); the connector keys (`mcpCredentialsMixin`, `defineMcpCredentialsCollection`, `MCP_CREDENTIALS_RESOURCE`, `MCP_CREDENTIALS_PREFIX`, `mcpCredentialSchema`, `McpCredential`, `mcpCredentialProblem`, `connectorKeyStatuses`); `ProjectRefusedError`, `projectRef` and `parseProjectRef`, `linkedProjectOf`, `projectCoordinatorTools`, `PROJECTS_FLOW`, `PROJECTS_PATTERN`, `CONNECTOR_KEYS_PATH` and `PROJECT_STATE_KEY`. Workforce no longer exports them, at any path.
- **A browser component imports them from `@flow-state-dev/projects/browser`**: `projectRef`, `parseProjectRef`, `ProjectAddressRef`, `checkRepositoryView`, `projectSetupView`, `projectsResource`, `privateProjectsResource`, `projectResourceStateSchema`, the keys above and the `ProjectSetup` and `ConnectorKeyStatus` types. `@flow-state-dev/workforce/browser` no longer has them.
- **What runs a project's work stays in Workforce**, with the same names: `projectWorkspace`, `projectWorkspaceMixin`, `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectScreenshots`, `projectSourceMixin`, `projectSourceTools`, `setWorkProjectAction`, `setWorkProjectTool` and `defineSetWorkProjectBlock`.
- Stored projects, their files and each user's keys keep their keys and shapes: nothing is migrated.
- `@flow-state-dev/core/helpers` gains `collectionAt`, `retryOnConflict`, `isAlreadyExists`, `isConcurrentModification` and `isResourceDeleted`, which both packages read.

Docs: catalog/workforce/projects.md, and packages/projects/README.md (a new README, from the names above)
