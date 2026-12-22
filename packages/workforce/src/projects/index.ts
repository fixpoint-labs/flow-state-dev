/**
 * Projects: shared and private `projects` rows and the writes that create
 * them.
 *
 * `collections.ts` is canonical for the project keys and row shapes;
 * `project-address.ts` for reaching a project by its visibility and id;
 * `project-ref.ts` for a project's address as one string;
 * `project-read.ts` for a project's read; `project-files.ts` for a member's read
 * of a project's files; `run-project.ts` for the one read of a coding run's
 * project and owner; `project-workspace.ts` for the run source a coding run
 * gets its files from; `project-source.ts` for the tools that read those files
 * without a run; `project-mcp-tools.ts` and `mcp-credentials.ts` for the
 * MCP servers a run gets and each user's keys for them;
 * `project-mcp-mixin.ts` for the same servers as a worker's tools; `work-project.ts` for
 * the action that sets the project a user's conversation works in.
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

export { projectChecks, projectScreenshots, type ProjectChecksResolver, type ProjectScreenshotsResolver } from "./project-checks";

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
  PROJECT_MCP_MIXIN,
  PROJECT_MCP_IDLE_MS,
  projectMcpMixin,
  type ProjectMcpMixinOptions
} from "./project-mcp-mixin";

export {
  projectMcpTools,
  type ProjectMcpServerConfig,
  type ProjectMcpServers,
  type ProjectMcpToolsOptions,
  type ProjectMcpToolsResolver,
  type RelayedMcpServer,
  type RelayedMcpTool
} from "./project-mcp-tools";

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

export {
  linkedProjectOf,
  projectCoordinatorTools,
  projectSetupOutputSchema,
  type ProjectSetup,
  type ProjectSetupView
} from "./project-coordinator";

export {
  projectWorkspace,
  projectWorkspaceMixin,
  type ProjectCheckout,
  type ProjectWorkspaceOptions,
  type ProjectWorkspaceRefusalReason
} from "./project-workspace";

export {
  defineSetWorkProjectBlock,
  setWorkProjectAction,
  setWorkProjectInputSchema,
  setWorkProjectOutputSchema,
  type SetWorkProjectInput,
  type SetWorkProjectOutput
} from "./work-project";

export { listedForCodingSchema, projectTools, setWorkProjectTool } from "./project-tools";

export {
  globProjectSourceOutputSchema,
  grepProjectSourceOutputSchema,
  PROJECT_SOURCE_MIXIN,
  projectSourceMixin,
  projectSourceTools,
  readProjectSourceOutputSchema,
  type ProjectSourceMixinOptions
} from "./project-source";
