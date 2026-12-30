// Step 3 of the guide: the skill activator with an evaluator for its third
// tier. Slash commands and keywords still resolve first; only a message
// neither matches reaches the evaluator, and its pick is final.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles, openRoot } from "@flow-state-dev/engine/folder";
import type { EvaluationModel } from "@flow-state-dev/core";
import {
  createSkillActivator,
  skillEvaluator,
  skillsFromFiles,
} from "@flow-state-dev/orchestration";

const skillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "skills");

// Listed by the engine's shared walk, which never follows a link; each skill is built from its folder's files.
await openRoot(skillsDir, "skills folder");
const listed = await listFiles(skillsDir);
const { skills: initialSkills, errors } = skillsFromFiles(
  await Promise.all(listed.files.map(async (file) => ({ path: file, content: await readFile(path.join(skillsDir, file), "utf8") }))),
);
for (const { name, error } of errors) {
  console.warn(`[routing-with-evaluators] skill "${name}" failed to load:`, error.message);
}

/** The parsed `SKILL.md` catalog, exported so tests can assert it loaded. */
export { initialSkills };

/**
 * The activator. With a model, tier 3 asks an evaluator on it. Without one,
 * the activator is built exactly as it would be with no `evaluator` option,
 * and no evaluator block exists.
 */
export function skillActivator(model?: string | EvaluationModel) {
  if (model === undefined) return createSkillActivator({ initialSkills });
  return createSkillActivator({
    initialSkills,
    evaluator: skillEvaluator(model),
  });
}
