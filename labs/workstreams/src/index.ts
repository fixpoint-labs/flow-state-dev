/** Option B with declared types, on the real engine. Not for merge. */
export { defineWorkstreamType, type WorkstreamType, type Gate, type GateContext, type Work } from "./define-type";
export { workstreamEntries, entryKey, type WorkstreamEntry } from "./entries";
export { workstreamFlow, childTasks, WORKSTREAM_FLOW } from "./workstream-flow";
export { FakeGitHub, type GitHubView, type GitHubActions } from "./github";
export { pullRequest } from "./types/pull-request";
export { issue } from "./types/issue";
export { project } from "./types/project";
export { lifecycle, phase, next, back, done, toPerson, type Lifecycle, type Phase, type Step } from "./lifecycle/define";
export { lifecycleFlow, unopenedSpawns, LIFECYCLE_FLOW } from "./lifecycle/flow";
export { feature, issue as issueLifecycle, project as projectLifecycle } from "./lifecycle/lifecycles";
