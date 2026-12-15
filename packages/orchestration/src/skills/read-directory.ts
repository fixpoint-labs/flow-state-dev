/**
 * One skill from the files of its folder.
 *
 * A skill is a folder: `<name>/SKILL.md` and any supporting files beside it.
 * Finding those files is the engine's shared walk (`@flow-state-dev/engine/folder`:
 * a kit's slot, or `listFiles` over a skills folder), which never follows a
 * link; this module only turns files into the `InitialSkill`s that
 * `createSkillsLibrary`'s `initialSkills` takes. It reads no disk.
 */

import type { InitialSkill, SkillFile } from "@flow-state-dev/core/types";
import { parseSkillMd, validateSkillName } from "./skill-md";

/** The manifest every skill folder holds. */
export const SKILL_MD = "SKILL.md";

/**
 * Build one skill from the files of its folder `name`, each by its path
 * relative to that folder (`"SKILL.md"`, `"references/api.md"`).
 *
 * @throws When the name breaks the skill naming rule, the folder has no
 *   `SKILL.md`, or the manifest does not parse or names another skill.
 */
export function skillFromFiles(name: string, files: readonly SkillFile[]): InitialSkill {
  validateSkillName(name);
  const manifest = files.find((file) => file.path === SKILL_MD);
  if (manifest === undefined) throw new Error(`Missing ${SKILL_MD} in "${name}/"`);
  // The folder is the skill's identity; a declared `name` must agree with it.
  parseSkillMd(manifest.content, { expectedName: name });
  const supporting = files.filter((file) => file !== manifest).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { name, skillMd: manifest.content, files: supporting.map((file) => ({ path: file.path, content: file.content })) };
}

/**
 * Every skill in a skills folder, from its files, each by its path relative to
 * that folder (`"review/SKILL.md"`, `"review/references/api.md"`). A file
 * directly in the folder is no skill and is passed over. A skill that does not
 * build is in `errors`, by name, and the rest still load.
 *
 * @example
 *   await openRoot(dir, "skills folder");
 *   const { files } = await listFiles(dir); // @flow-state-dev/engine/folder
 *   const { skills } = skillsFromFiles(await Promise.all(files.map(async (path) => ({ path, content: await readFile(join(dir, path), "utf8") }))));
 */
export function skillsFromFiles(files: readonly SkillFile[]): { skills: InitialSkill[]; errors: Array<{ name: string; error: Error }> } {
  const folders = new Map<string, SkillFile[]>();
  for (const file of files) {
    const slash = file.path.indexOf("/");
    if (slash < 0) continue;
    const name = file.path.slice(0, slash);
    folders.set(name, [...(folders.get(name) ?? []), { path: file.path.slice(slash + 1), content: file.content }]);
  }
  const skills: InitialSkill[] = [];
  const errors: Array<{ name: string; error: Error }> = [];
  for (const [name, inside] of folders) {
    try {
      skills.push(skillFromFiles(name, inside));
    } catch (error) {
      errors.push({ name, error: error as Error });
    }
  }
  return { skills, errors };
}
