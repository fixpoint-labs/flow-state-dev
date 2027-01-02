# @flow-state-dev/projects

## 0.2.0

### Minor Changes

- 4cda6f5: Text from outside can be checked for attempts to misuse the agent that reads it (FIX-3452). Build one check with `utility.outsideTextCheck({ model: "typesafe-ai/jev" })` and pass it as `outsideText` to `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent` or `claudeCodeHarness`. A flagged text still arrives, with a warning beside it, and the conversation gets an `outside-text` line naming its source, author and score. When no model can answer, the text arrives marked as not checked. Without the option nothing is checked and nothing is said. Workstation turns it on for everyone. It is a warning, not a limit on what an agent may do: files in a checkout, output a command saved to a file, a command Claude Code leaves in the background or watches, and provider-run web search are not checked. Docs: new page `build/outside-text`, after Human in the loop; the fetch, search, crawl, bash and MCP tool pages; the Claude Code page; the core, tools and workforce READMEs.

### Patch Changes

- 71c47a9: A tool's `timeoutMs` now stops the tool, not only the wait for it (FIX-3432). At the limit the attempt's `ctx.signal` aborts and the call fails with `tool "<name>" timed out after <n>` (such as `30s`), where it said `tool:<name> timed out after <n>ms`. A retry starts only once the attempt before it was aborted, a late result is dropped, and a person's stop still reads as a stop and runs no retry. `withDeadline` is exported from core for a block that bounds its own work the same way.

  MCP tool calls, and each server's connect and tool listing, give up after 60 seconds; a server that misses it is marked errored and the other servers' tools are kept. Set `timeoutMs` on `MCPServerConfig`, or on a project's `ProjectMcpServerConfig`, to change it, or `false` for none. `fetch` gives up after 30 seconds and `search` after 60, each with a `timeoutMs` option (`false` for none), and both pass the stop to the provider's request. `fetchValidated` accepts `timeoutMs: false`.

  Docs: reference/tools.md, catalog/tools/fetch.md, catalog/tools/search.md, catalog/tools/mcp.md, reference/generators.md

- acb70ec: A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

  `ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

  Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.

- a31e9ce: Shift Manager and the Claude Code-style starter are gone; Workstation is the app a Workforce team is worked through (FIX-3457). `@flow-state-dev/shift-manager` gets no further releases, and the versions already published keep working against the packages they were released with. `labs/claude-code-style` is no longer in the repository; a fork made from it keeps its own copy.

  - `deriveSuspensions` leaves `@flow-state-dev/react/internal`, which only Shift Manager read it from. `useSuspensions` is unchanged.
  - Unchanged, and now named in their READMEs because no app here shows them: `projectSourceMixin` (with `ProjectSourceMixinOptions`), which gives a worker read-only tools over its session's project; `CreateProjectOutput` and `createProjectOutputSchema`, what the projects flow's `createProject` action answers; and `listedRepository`, which maps a repository address to the local path a workspace host lists.

  Docs: remove the Shift Manager and Claude Code-style starter pages, with redirects to the Workstation starter page; take both out of the starters list, Run a starter, the glossary (its Shift Manager section, its layer figure and the Shift Coordinator entry) and the pages that link them (Projects, Error reporter, Messaging, the Workforce and CLI references, the catalog index), and the generated API reference entry; `packages/projects/README.md` and `packages/workspace/README.md` name the exports above.

- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [1ccc610]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [216d15e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [0521a20]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [14d24a2]
- Updated dependencies [74af4a9]
- Updated dependencies [b63f512]
- Updated dependencies [36f1eb1]
- Updated dependencies [6aa1e8f]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [3335c1d]
- Updated dependencies [6d7af91]
- Updated dependencies [d724a93]
- Updated dependencies [c57fced]
- Updated dependencies [e3a18b6]
- Updated dependencies [7f92d7c]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [51fadb2]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [c2f69fb]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [ddaf170]
- Updated dependencies [a31e9ce]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/tools@0.6.0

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
