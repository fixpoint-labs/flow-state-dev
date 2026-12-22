/**
 * A project's work on Workforce's machinery: which project a coding run works
 * on (`run-project.ts`), the lookup Workforce hands every run tool
 * `@flow-state-dev/projects` offers, which reads the conversation's project
 * and the conversation board's held task; and the action that sets the
 * project a user's conversation works in (`work-project.ts`), which writes
 * Workforce's session fields.
 *
 * The projects themselves, their rows, reads and writes, and the run tools
 * (the run source, MCP servers, checks and source reads), are
 * `@flow-state-dev/projects`, which never imports Workforce.
 */

export { runProjectLookup } from "./run-project";

export {
  defineSetWorkProjectBlock,
  setWorkProjectAction,
  setWorkProjectInputSchema,
  setWorkProjectOutputSchema,
  setWorkProjectTool,
  type SetWorkProjectInput,
  type SetWorkProjectOutput
} from "./work-project";
