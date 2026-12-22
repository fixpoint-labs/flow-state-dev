/**
 * `@flow-state-dev/projects/internal` — names other FSD packages share with
 * this one, not an adopter's surface: how Workforce reaches a project's
 * collections and checks a member when it runs a project's work, and the
 * workspace read Workforce's `sourceReadMixin` shares.
 */

export {
  PROJECT_ENTRY_RESOURCES,
  PROJECT_FILE_RESOURCES,
  projectFilesAccessor,
  projectResourcesAt
} from "./project-address";
export { isMember } from "./membership-gate";
export { repositoryProblem } from "./repository-value";
export { readProjectSourceFor } from "./project-source";
