/**
 * `@flow-state-dev/projects/internal` — names other FSD packages share with
 * this one, not an adopter's surface: how Workforce reaches a project's
 * collections and checks who may work on it when it runs its work, and the
 * workspace read Workforce's `sourceReadMixin` shares.
 */

export {
  PROJECT_ENTRY_RESOURCES,
  PROJECT_FILE_RESOURCES,
  projectFilesAccessor,
  projectResourcesAt
} from "./project-address";
export { repositoryProblem } from "./repository-value";
export { mayWorkOn } from "./run-project";
export { readProjectSourceFor } from "./project-source";
