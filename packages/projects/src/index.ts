/**
 * `@flow-state-dev/projects`: shared and private `projects` rows, the writes
 * that create and change them, and what reads only them.
 *
 * `collections.ts` is canonical for the project keys and row shapes;
 * `project-address.ts` for reaching a project by its visibility and id;
 * `project-ref.ts` for a project's address as one string;
 * `project-read.ts` for a project's read; `project-files.ts` for a member's read
 * of a project's files; `mcp-credentials.ts` for each user's keys for a
 * project's MCP servers; `project-tools.ts` for the writes as a worker's tools.
 *
 * What runs on a project: `run-project.ts` for the one read of a coding run's
 * project and owner (`runProjectOf`), behind the host's `RunProjectLookup`;
 * `project-workspace.ts` for the run source; `project-mcp-tools.ts` and
 * `project-mcp-mixin.ts` for the MCP servers a run and a conversation get;
 * `project-checks.ts` for its checks; `project-source.ts` for the
 * source-read tools.
 *
 * Which project a run works on is the host's to say: Workforce passes its
 * lookup in (`runProjectLookup`), and keeps the action that sets the project
 * a user's conversation works in. Workforce depends on this package, never
 * the reverse.
 */
export {
  definePrivateProjectFilesCollection,
  definePrivateProjectsCollection,
  defineProjectFilesCollection,
  defineProjectsCollection,
  NO_PROJECT_ID,
  PRIVATE_PROJECT_FILES_RESOURCE,
  PRIVATE_PROJECTS_RESOURCE,
  PROJECT_FILES_RESOURCE,
  projectAddressSchema,
  projectFileSchema,
  projectFilesPrefix,
  PROJECTS_RESOURCE,
  projectResourceStateSchema,
  projectVisibilitySchema,
  type ProjectAddress,
  type ProjectVisibility,
  type ProjectFile,
  type ProjectResourceState
} from "./collections";

export {
  createProjectInputSchema,
  createProjectOutputSchema,
  defineProjectBlocks,
  repositoryCheckAnswerSchema,
  setBriefInputSchema,
  setBriefOutputSchema,
  setChecksInputSchema,
  setChecksOutputSchema,
  setMcpServersInputSchema,
  setMcpServersOutputSchema,
  setRepositoryInputSchema,
  setRepositoryOutputSchema,
  type CreateProjectInput,
  type CreateProjectOutput,
  type CheckRepositoryView,
  type ProjectBlocks,
  type ProjectBlocksOptions,
  type RepositoryCheck,
  type RepositoryCheckAnswer,
  type SetBriefInput,
  type SetChecksInput,
  type SetMcpServersInput,
  type SetRepositoryInput
} from "./project-writes";

export { checkedMcpServers, isMcpServerName } from "./mcp-server-name";

export {
  connectorKeyStatuses,
  type ConnectorKeyStatus,
  defineMcpCredentialsCollection,
  MCP_CREDENTIALS_PREFIX,
  MCP_CREDENTIALS_RESOURCE,
  mcpCredentialProblem,
  mcpCredentialSchema,
  mcpCredentialsMixin,
  type McpCredential
} from "./mcp-credentials";

export {
  readProjectFilesInputSchema,
  readProjectFilesOutputSchema,
  type ReadProjectFilesInput,
  type ReadProjectFilesOutput
} from "./project-files";

export { ProjectRefusedError, type ProjectRefusalReason } from "./project-refusal";

export {
  listedProjectSchema,
  listProjects,
  listProjectsInputSchema,
  listProjectsOutputSchema,
  readProject,
  readProjectInputSchema,
  readProjectOutputSchema,
  type ListProjectsOutput,
  type ReadProjectInput,
  type ReadProjectOutput
} from "./project-read";

export { parseProjectRef, projectRef } from "./project-ref";

export { CONNECTOR_KEYS_PATH, PROJECTS_FLOW, PROJECTS_PATTERN } from "./project-keys";

export { listedForCodingSchema, projectTools } from "./project-tools";

export {
  projectWorkspaceMixin,
  runProjectOf,
  type ProjectWorkspaceRefusalReason,
  type RunProject,
  type RunProjectLookup
} from "./run-project";

export { projectWorkspace, type ProjectCheckout, type ProjectWorkspaceOptions } from "./project-workspace";

export {
  projectMcpTools,
  type ProjectMcpServerConfig,
  type ProjectMcpServers,
  type ProjectMcpToolsOptions,
  type ProjectMcpToolsResolver,
  type RelayedMcpServer,
  type RelayedMcpTool
} from "./project-mcp-tools";

export { PROJECT_MCP_IDLE_MS, PROJECT_MCP_MIXIN, projectMcpMixin, type ProjectMcpMixinOptions } from "./project-mcp-mixin";

export { projectChecks, type ProjectChecksResolver } from "./project-checks";

export {
  globProjectSourceOutputSchema,
  grepProjectSourceOutputSchema,
  PROJECT_SOURCE_MIXIN,
  projectSourceMixin,
  projectSourceTools,
  readProjectSourceOutputSchema,
  sourceReadTools,
  type ProjectSourceMixinOptions,
  type SourceRead,
  type SourceReadWording
} from "./project-source";
