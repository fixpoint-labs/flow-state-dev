/**
 * `@flow-state-dev/workforce/loader` — the workforce folder's conventions, as
 * the workforce kit reads them.
 *
 * The kit declares one slot per convention (`workforceFileSlots`: workers,
 * hirers (each `WORKER.md`'s root), teams, skills, packages, resources, references, and the `code` `fsdev gen`
 * registers), each with the files it reads and a reader handed one file at a
 * time by the engine's shared walk, from every folder in scope.
 * `assembleRoster` puts the fills back together into workers carrying their
 * skills, packages and team, and `readWorkforceRoster` runs that read over a
 * host's folders with nothing hired.
 *
 * **One rule binds every reader, and the next one added beside them.** A file
 * a reader cannot load fails the install, naming it; a file no slot reads is a
 * line in the install report — never passed over in silence.
 */

export { readWorkforceFills, readWorkforceRoster } from "./read-roster";
export { assembleRoster, type WorkforceFills, type WorkforceRoster } from "./roster";
export { teamKey } from "./read-team";
export { workforceFileSlots } from "./slots";
