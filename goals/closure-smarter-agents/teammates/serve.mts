/**
 * How the closure serves Teammates for one run: the run's working folder as
 * Teammates' folder (its store in `.flow-state/data/teammates/`), Teammates' own
 * config, and the settings it is started with. Kept apart from `run.mts`, which
 * runs the closure when imported, so the graders can read what each pass
 * serves without serving it.
 */
import { join } from "node:path";
import type { ClosurePass, serveFsdev } from "../closure.mts";
import type { Draw } from "../fixtures.mts";

/** The user every ask is made as. */
export const USER = "u_closure";
/** Teammates' package in the tree at `root`. */
const lab = (root: string) => join(root, "packages", "teammates");
/** The lab's workforce tree in the tree at `root`. */
export const tree = (root: string) => join(lab(root), "workforce");
/** The run's store: in the folder `workdir`'s data root, fresh with a fresh folder. */
export const storeFile = (workdir: string) => join(workdir, ".flow-state", "data", "teammates", "teammates.sqlite");

/**
 * `serveFsdev`'s options for one run: `workdir` as Teammates' folder, opened as `teammates start`
 * opens one (`fsdev.config.mts`). `fsdev serve`, not the command, because the pass's model is
 * served through its own config. The coder's check is pinned from the start-up environment.
 */
export function teammatesServe(d: Draw, p: ClosurePass, scratch: string, workdir: string): Parameters<typeof serveFsdev>[0] {
  return {
    root: p.root,
    cwd: workdir,
    // Named, not found in the folder: on Haiku it is the config `haiku.config.mts` loads.
    args: ["--config", join(lab(p.root), "fsdev.config.mts")],
    model: p.model,
    logTo: join(scratch, "server.log"),
    env: {
      TEAMMATES_USER: USER,
      TEAMMATES_HARNESS: "claude-code",
      // The working folder's checks are its data, like a project's in the other apps: a fixture, not a switch.
      TEAMMATES_CHECKS: d.coder.check,
    },
  };
}
