/**
 * Public surface of `@flow-state-dev/claude-code`: the in-process Agent SDK
 * handler block, its opt-in mixin, the resolver seam, the start-time
 * account probe and model list, the environment pass-list a run needs, the
 * readiness check, the session-continuity provider, the removal hook that takes a removed
 * worktree's project folder, the two collections
 * the work recorder writes, the line naming what a run loaded, the
 * workspace mixin, the types of the
 * tools `mcpTools` relays, handle and wire types, and typed errors.
 *
 * Every name here carries the package's name (`ClaudeCode`, `claudeCode`,
 * `CLAUDE_CODE_`), as Codex's and Cursor's carry theirs. Shapes every harness
 * shares (the plan record, the model list, the readiness answer) are core's,
 * on `@flow-state-dev/core/harness`.
 */
export {
  claudeCodeAgent,
  claudeCodeSessionStateSchema,
  CLAUDE_CODE_SESSION_ID_KEY,
  CLAUDE_CODE_AGENT_RUNS_KEY,
  type ClaudeCodeAgentOptions,
  type ClaudeCodeSandboxSettings,
} from "./agent";
export {
  type ClaudeCodeMcpTool,
  type ClaudeCodeMcpToolServer,
  type ClaudeCodeMcpTools,
} from "./mcp-tools";
export { createClaudeCodeAgentMixin } from "./mixin";
export {
  defaultResolveClaudeCodeAgent,
  createDefaultResolveClaudeCodeAgent,
  type ClaudeCodeSdkImporter,
} from "./sdk-client";
export {
  checkClaudeCodeReadiness,
  type ClaudeCodeReadinessOptions,
  CLAUDE_CODE_SIGN_IN_REMEDY,
  probeClaudeCodeAccount,
  type ClaudeCodeAccountProbe,
  type ProbeClaudeCodeAccountOptions,
} from "./account-probe";
export { CLAUDE_CODE_PASS } from "./env-pass";
export { claudeCodeStateRemover, type ClaudeCodeStateRemoverOptions } from "./state-remover";
export {
  applyClaudeCodeAuthPreference,
  type ApplyClaudeCodeAuthPreferenceOptions,
  CLAUDE_CODE_AUTH_VAR,
  type ClaudeCodeAuthPreference,
  readClaudeCodeAuthPreference,
} from "./auth-preference";
export {
  listClaudeCodeModels,
  type ClaudeCodeModelInfo,
  type ClaudeCodeModelVariant,
  type ListClaudeCodeModelsOptions,
} from "./model-list";
// What a run loaded, as it reported it: the keyed line `claudeCodeAgent` writes. Also on `./browser`.
export { CLAUDE_CODE_LOADED, readClaudeCodeLoaded, type ClaudeCodeLoaded } from "./loaded";
export {
  createClaudeCodeSessionProvider,
  type ClaudeCodeSession,
} from "./session";
export {
  CLAUDE_CODE_SOURCE,
  claudeCodeAgentHandleSchema,
  type ClaudeCodeAgentHandle,
  type ClaudeCodeResultSubtype,
  type ClaudeCodeSdkMessage,
  type ResolveClaudeCodeAgent,
  type ResolvedClaudeCodeAgent,
  type ClaudeCodeQuery,
  type ClaudeCodeQueryOptions,
  type ClaudeCodeEffort,
  type ClaudeCodeSettingSource,
  type ClaudeCodeSystemPrompt,
  type ClaudeCodeToolApprovalRequest,
  type ClaudeCodeToolApprovalDecision,
  type ClaudeCodeCanUseTool,
  type ClaudeCodeSdkToolDecision,
} from "./types";
export type { ClaudeCodeSpawnOptions } from "./process-exit";
export {
  CLAUDE_CODE_FILE_OPS,
  CLAUDE_CODE_GAPS,
  claudeCodeFileOpsCollection,
  claudeCodeGapsCollection,
  claudeCodeFileOpStateSchema,
  claudeCodeWorkRecorderResources,
  type ClaudeCodeFileOpKind,
} from "./work-collections";
export { ClaudeCodeSdkNotInstalledError, ClaudeCodeAgentRunError, ClaudeCodeAgentAbortedError } from "./errors";
export { CLAUDE_CODE_HARNESS, readClaudeCodeUsage, type ReadClaudeCodeUsageOptions } from "./usage";
// Claude Code as a harness value, for the harness kit's `harnesses` slot.
export { claudeCodeHarness, type ClaudeCodeHarnessOptions } from "./harness";

export { createClaudeCodeWorkspaceMixin } from "./workspace";
export type {
  ClaudeCodeWorkspaceMixinOptions,
  ClaudeCodeWorkspaceCollectionSpec,
} from "./workspace";
export {
  CLAUDE_CODE_WORKSPACE_OUTCOMES,
  claudeCodeWorkspaceOutcomesCollection,
  claudeCodeWorkspaceOutcomeStateSchema,
  claudeCodeWorkspaceResources,
} from "./workspace-collections";
