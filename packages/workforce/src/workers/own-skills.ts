/**
 * A user's own skills: the ones `writeSkill` writes (`./skill-tools`), stored
 * one row per skill at user scope, keyed by the skill's name, beside the
 * roster. A worker on the user's roster names one the way it names a skill
 * the files register, and the turn resolves it from here when nothing the
 * installation registers holds the name.
 *
 * A row holds the skill's whole `SKILL.md` and when it was last written. The
 * time is what lets an edit reach a worker that already holds a copy: a copy
 * seeded before the row was last written is refreshed on that worker's next
 * turn (the agent flow's `requestStarted`).
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import type { InitialSkill, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import { OWN_SKILLS_PATTERN } from "./keys";

/** One stored skill: its `SKILL.md` text, and when it was last written (ISO). */
export const ownSkillStateSchema = z.object({
  skillMd: z.string().min(1),
  writtenAt: z.string().min(1)
});

/** One of the user's own skills, as a turn resolves it. */
export interface OwnSkill {
  readonly skill: InitialSkill;
  /** When its row was last written, ISO. */
  readonly writtenAt: string;
}

/** The user-scoped collection of a user's own skills. */
export const ownSkillsCollection = defineResourceCollection({
  pattern: OWN_SKILLS_PATTERN,
  scope: "user",
  flowIsolation: false,
  stateSchema: ownSkillStateSchema
});

/**
 * The user's own skills among `names`, read now from `collection`, in the
 * order `names` gives them. A name with no row, or a row that can't be read,
 * is left out: the caller's refusal names it as a skill nothing registers.
 */
export async function readOwnSkills(collection: ResourceCollectionRef, names: readonly string[]): Promise<OwnSkill[]> {
  const found: OwnSkill[] = [];
  for (const name of new Set(names)) {
    const parsed = ownSkillStateSchema.safeParse((await collection.getOptional(name))?.state);
    if (parsed.success) found.push({ skill: { name, skillMd: parsed.data.skillMd }, writtenAt: parsed.data.writtenAt });
  }
  return found;
}
