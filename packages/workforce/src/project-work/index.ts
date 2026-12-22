/**
 * A project's work on Workforce's machinery: the one read of a coding run's
 * project and owner (`run-project.ts`), which reads the conversation board's
 * held task and filing session; the run source a coding run gets its files
 * from (`project-workspace.ts`); the MCP servers it gets (`project-mcp-tools.ts`)
 * and the same servers as a worker's tools (`project-mcp-mixin.ts`); its checks
 * (`project-checks.ts`); the tools that read a project's files without a run
 * (`project-source.ts`); and the action that sets the project a user's
 * conversation works in (`work-project.ts`), which writes Workforce's session
 * fields.
 *
 * The projects themselves, their rows, reads and writes, are
 * `@flow-state-dev/projects`, which never imports Workforce.
 */

export { projectChecks, projectScreenshots, type ProjectChecksResolver, type ProjectScreenshotsResolver } from "./project-checks";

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
  setWorkProjectTool,
  type SetWorkProjectInput,
  type SetWorkProjectOutput
} from "./work-project";

export {
  globProjectSourceOutputSchema,
  grepProjectSourceOutputSchema,
  PROJECT_SOURCE_MIXIN,
  projectSourceMixin,
  projectSourceTools,
  readProjectSourceOutputSchema,
  type ProjectSourceMixinOptions
} from "./project-source";
