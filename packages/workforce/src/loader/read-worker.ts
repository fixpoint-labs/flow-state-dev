/**
 * The worker convention's reader: one `WORKER.md` into a neutral manifest.
 *
 * The walk hands it `workforce/org/workers/<name>/WORKER.md` or
 * `workforce/teams/<team>/workers/<name>/WORKER.md`. An org worker's id is its
 * bare folder name; a team worker's is `<team>.<name>`. Frontmatter is carried
 * verbatim, so a key a consumer claims tomorrow arrives unchanged today; the
 * only keys it reads are the dialect's own — a required `description`, and the
 * keys it refuses by name. It builds no flow, no agent and no registry —
 * turning a record into a running worker is the worker factory's job.
 *
 * A reader that throws fails the install, naming the file.
 */

import type { SlotFile } from "@flow-state-dev/core";
import { parseFrontmatterYaml, splitFrontmatter } from "@flow-state-dev/orchestration/internal";
import {
  REFUSED_PERSONA_KEY,
  REFUSED_PERSONA_KEY_MESSAGE,
  REFUSED_WORKER_ID_KEY_MESSAGE,
  REFUSED_WORKER_PACKAGES_KEY_MESSAGE,
  REFUSED_WORKER_SKILLS_KEY_MESSAGE,
  REFUSED_WORKER_TOOLS_KEY_MESSAGE,
  REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE,
  WORKER_ID_KEY,
  WORKER_PACKAGES_KEY,
  WORKER_SKILLS_KEY,
  WORKER_TOOLS_KEY,
  TEAM_INSTRUCTIONS_KEY,
  type WorkerManifest,
} from "../manifest";
import { validateSegment } from "./segments";
import { placeOf } from "./tree-path";

/** The document that describes a worker. */
const WORKER_MD = "WORKER.md";

/** A worker as the slot holds it: its manifest, the root its file was found in, and that file as the walk found it. */
export type WorkerEntry = WorkerManifest & { readonly root: string; readonly file?: Pick<SlotFile, "path" | "scope" | "plugin"> };

/**
 * Read one `WORKER.md` into its worker, keyed by its id.
 *
 * @throws When a folder name breaks the segment rules, the file has no
 *   frontmatter or `description`, or it declares a key the framework imposes.
 */
export function readWorker(file: SlotFile): Record<string, WorkerEntry> {
  const place = placeOf(file);
  const workerName = place.worker!;
  // Identity first: a folder whose segments break the rules has no id to be
  // reported under, so there is nothing to be gained by reading its file.
  const id = mintWorkerId(place.team, workerName);
  const { declared, body } = parseWorkerMd(file.text, workerName);
  const refused = refusedDeclaration(declared, workerName);
  if (refused !== undefined) throw refused;
  const where = { path: file.path, scope: file.scope, ...(file.plugin === undefined ? {} : { plugin: file.plugin }) };
  return { [id]: { id, declared, body, root: place.root, file: where } };
}

function parseWorkerMd(
  text: string,
  workerName: string,
): { declared: Record<string, unknown>; body: string } {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml.trim().length === 0) {
    throw new Error(
      `${WORKER_MD} in "${workerName}/" has no frontmatter — a worker file needs at least a \`description\``,
    );
  }

  const declared = parseFrontmatterYaml(yaml);
  const description = declared["description"];
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new Error(
      `${WORKER_MD} in "${workerName}/" must declare a non-empty \`description\``,
    );
  }
  const name = declared["name"];
  if (name !== undefined && (typeof name !== "string" || name.trim().length === 0)) {
    throw new Error(
      `${WORKER_MD} in "${workerName}/" declares a \`name\` that is not a non-empty string`,
    );
  }

  return { declared, body };
}

/**
 * The refusal a `WORKER.md` earns by declaring a key the framework imposes, or
 * `undefined` when it declares neither.
 *
 * Both rules are the dialect's, not a consumer's, and they are what keeps
 * "carried verbatim" safe to promise: a key nobody has claimed arrives
 * unchanged, but a key that has been *unclaimed* is not the same thing as a key
 * nobody ever read, and reading a file that still uses one as if it simply held
 * an unknown key is how a worker boots with no instructions and no complaint.
 *
 * Checked in the order the keys were added, so a file using two of them names
 * the first — the same sentence a reader saw before this became its own
 * condition.
 *
 * **Hand-maintained, and knowingly so.** This is not `hire.ts`'s
 * `CONTRACT_KEYS`, which is now read off `workerConfigSchema()` precisely
 * because a second copy of that membership drifts. The set here is a different
 * set — the contract's keys MINUS `instructions`, which a file may legitimately
 * declare, PLUS `persona`, which the contract does not carry at all — and each
 * key answers with its own wording. A shared list would have to unify those
 * wordings to exist, which would cost more than it saves. So a sixth imposed
 * key needs a sixth condition here, deliberately, and the test beside each one
 * is what notices when it is missing.
 */
function refusedDeclaration(
  declared: Record<string, unknown>,
  workerName: string,
): Error | undefined {
  if (Object.hasOwn(declared, REFUSED_PERSONA_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_PERSONA_KEY_MESSAGE}`);
  }

  // The second imposed key, refused at this door for the reason the first is.
  if (Object.hasOwn(declared, WORKER_SKILLS_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_WORKER_SKILLS_KEY_MESSAGE}`);
  }

  // The third. Refused from the shared constant, never a literal spelled in
  // here, so a rename moves this door with the others instead of leaving one
  // of them open with nothing said.
  if (Object.hasOwn(declared, TEAM_INSTRUCTIONS_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE}`);
  }

  // The fourth. A file that reaches a caller carrying this key is a file whose
  // worker would run holding tools no folder of its registers — and a key refused
  // at the hire but accepted here is the same file getting two answers
  // depending on which door read it.
  if (Object.hasOwn(declared, WORKER_TOOLS_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_WORKER_TOOLS_KEY_MESSAGE}`);
  }

  // The fifth, for the fourth's reason: a worker carrying packages no folder of
  // its holds.
  if (Object.hasOwn(declared, WORKER_PACKAGES_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_WORKER_PACKAGES_KEY_MESSAGE}`);
  }

  // The sixth: a worker signing as whichever worker its file named.
  if (Object.hasOwn(declared, WORKER_ID_KEY)) {
    return new Error(`${WORKER_MD} in "${workerName}/" ${REFUSED_WORKER_ID_KEY_MESSAGE}`);
  }

  return undefined;
}

/**
 * Mint a worker's whole identity from its folder: `"<teamId>.<workerName>"`
 * for a team worker, the bare `"<workerName>"` for an org worker.
 *
 * The one place this string is built. Team-qualified so two teams can each have
 * a "lead" without coordinating names, and dot-joined because a `/` inside an
 * id survives registration and then fails to route — the identity is a flow
 * instance id, and a slashed one 404s on every flow route. An org worker's id
 * carries no dot, so it can never equal a team worker's: `shift-coordinator` and
 * `eng.shift-coordinator` are two workers. `parseDeclaredWorkerId` reads both shapes
 * back.
 *
 * Throws when either segment breaks the rules, naming the rule: an id that
 * cannot be addressed is worse than a startup failure.
 */
function mintWorkerId(teamId: string | undefined, workerName: string): string {
  if (teamId !== undefined) validateSegment(teamId, "Team");
  validateSegment(workerName, "Worker");
  return teamId === undefined ? workerName : `${teamId}.${workerName}`;
}
