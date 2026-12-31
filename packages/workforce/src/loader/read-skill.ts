/**
 * The skills convention's reader: one file of a skill folder, at any level.
 *
 * A skill is a folder, `skills/<name>/`, holding a `SKILL.md` and any files
 * beside it, and the folder may sit at the org level, a team's, or a worker's
 * own. The walk hands every file in it here, one at a time; the roster puts
 * each folder's files back together (`skillFromFiles`) and decides which
 * worker sees which folder, by where it sits.
 *
 * Reading per worker is what makes teams isolated: two teams may each have a
 * `review`, and neither worker's set holds the other's. Skill names stay bare.
 *
 * A reader that throws fails the install, naming the file.
 */

import type { SlotFile } from "@flow-state-dev/core";
import { SKILL_MD, parseFrontmatterYaml, splitFrontmatter } from "@flow-state-dev/orchestration/internal";
import { REFUSED_SKILL_SCOPE_KEY, REFUSED_SKILL_SCOPE_KEY_MESSAGE } from "../manifest";
import { placeOf } from "./tree-path";

/** One file of a skill folder, as the slot holds it. */
export interface SkillFileEntry {
  /** The root it was found in. */
  readonly root: string;
  /** The level its `skills/` folder sits at: `org`, `teams/eng`, `teams/eng/workers/lead`. */
  readonly level: string;
  /** The skill's folder name. */
  readonly skill: string;
  /** Its path inside the skill's folder: `SKILL.md`, `references/api.md`. */
  readonly path: string;
  readonly content: string;
  /** Whether a plugin's `workingRoot` named it: read from the working root, under that plugin's enable. */
  readonly fromWorkingRoot?: true;
}

/**
 * Read one file of a skill folder.
 *
 * @throws When it is a `SKILL.md` declaring `scope:`, the key this door
 *   refuses. Read off the raw text, because the skill parser carries a key it
 *   does not know straight through.
 */
export function readSkillFile(file: SlotFile): SkillFileEntry {
  const place = placeOf(file);
  const [, skill, ...inner] = place.rest;
  const at = `${place.level}/skills/${skill}`;
  const path = inner.join("/");
  if (path === SKILL_MD && Object.hasOwn(parseFrontmatterYaml(splitFrontmatter(file.text).yaml), REFUSED_SKILL_SCOPE_KEY)) {
    throw new Error(`${SKILL_MD} in "${at}/" ${REFUSED_SKILL_SCOPE_KEY_MESSAGE}`);
  }
  return { root: place.root, level: place.level, skill: skill!, path, content: file.text, ...(file.workingRoot === undefined ? {} : { fromWorkingRoot: true as const }) };
}
