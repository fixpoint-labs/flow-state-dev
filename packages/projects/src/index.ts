/**
 * `@flow-state-dev/projects`: shared and private `projects` rows, the writes
 * that create and change them, and what reads only them.
 *
 * `collections.ts` is canonical for the project keys and row shapes;
 * `project-address.ts` for reaching a project by its visibility and id;
 * `project-ref.ts` for a project's address as one string;
 * `project-read.ts` for a project's read; `project-files.ts` for a member's read
 * of a project's files; `mcp-credentials.ts` for each user's keys for a
 * project's MCP servers; `project-coordinator.ts` for the project a session is
 * linked to and the project setup view; `project-tools.ts` for the writes as a
 * worker's tools.
 *
 * What runs a project's work on Workforce's machinery stays in Workforce,
 * which depends on this package and never the reverse: the one read of a
 * coding run's project and owner (`runProjectOf`), the run source and MCP
 * servers a run gets from it, its checks, the source-read tools, and the
 * action that sets the project a user's conversation works in.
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

export { CONNECTOR_KEYS_PATH, PROJECT_STATE_KEY, PROJECTS_FLOW, PROJECTS_PATTERN } from "./project-keys";

export {
  linkedProjectOf,
  projectCoordinatorTools,
  projectSetupOutputSchema,
  type ProjectSetup,
  type ProjectSetupView
} from "./project-coordinator";

export { listedForCodingSchema, projectTools } from "./project-tools";
