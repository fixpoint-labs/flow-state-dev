/**
 * Helpers for reading and mutating the per-session "active skills" state.
 *
 * Active skills live in session state under the `activeSkills` key (an
 * array of `ActiveSkillEntry` records) so dynamic context formatters can
 * read them without needing access to a sequencer scope. We intentionally
 * use session state — not request — so a multi-step request shares the
 * activation set across iterations of the generator's tool loop.
 *
 * V1 deactivation policy: skills remain active for the lifetime of the
 * session unless explicitly deactivated. This is the simplest correct
 * behavior for the expected use case (one-shot or short multi-turn flows).
 */

import { z } from "zod";
import { skillActivationSourceSchema } from "./skill-activation-types";

/** One active-skill record: an inline activation of one skill. */
const activeSkillEntrySchema = z.object({
  /** Name of the skill directory in the collection. */
  name: z.string(),
  mode: z.literal("inline"),
  /** Substituted for $ARGUMENTS in the skill body. */
  input: z.string().optional(),
  /** Milliseconds since epoch. */
  activatedAt: z.number(),
  /** Set by the up-front matcher; model-initiated activations leave this absent. */
  source: skillActivationSourceSchema.optional(),
});

/**
 * Zod schema for a single active-skill array field. Reused by the v2
 * per-generator binding (`skills.with({ activeState })` contributes this
 * as the field schema at the chosen scope, and a block-state default binds it
 * onto the generator's own `stateSchema`, through the fragment below).
 */
export const activeSkillsArraySchema = z.array(activeSkillEntrySchema).optional().default([]);

/** A single active-skill record produced by the schema. */
export type ActiveSkillEntry = z.infer<typeof activeSkillEntrySchema>;

/** What an inline skill activation answers: the skill, its mode and the message shown. */
export const inlineActivationOutputSchema = z.object({
  skill: z.string(),
  mode: z.literal("inline"),
  message: z.string(),
});

/** Zod schema for the `activeSkills` state fragment a block-state binding declares. */
export const activeSkillStateSchema = z.object({
  activeSkills: activeSkillsArraySchema,
});

/**
 * The stored entries at `field` that parse as active-skill records. An entry
 * that does not (a retired mode, a malformed record) is dropped, not migrated:
 * its body is never injected, and the next write leaves it out.
 */
export function readActiveSkills(state: unknown, field = "activeSkills"): ActiveSkillEntry[] {
  if (state === null || typeof state !== "object") return [];
  const entries = (state as Record<string, unknown>)[field];
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const parsed = activeSkillEntrySchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Append (or replace, if same name and mode) an active-skill record.
 * Pure — caller is responsible for persisting the returned array.
 */
export function pushActiveSkill(
  current: ActiveSkillEntry[],
  next: ActiveSkillEntry,
): ActiveSkillEntry[] {
  const filtered = current.filter(
    (e) => !(e.name === next.name && e.mode === next.mode),
  );
  return [...filtered, next];
}

/** Compute the union of `allowed-tools` across the active-skill set. */
export function unionAllowedTools(
  active: ActiveSkillEntry[],
  perSkillAllowed: Record<string, string[] | undefined>,
): string[] | undefined {
  if (active.length === 0) return undefined;
  const out = new Set<string>();
  let anyDeclared = false;
  for (const entry of active) {
    // BP-031: a skill name is caller/authoring-supplied, so a plain `[]` lookup could
    // resolve an inherited `Object.prototype` member (e.g. "constructor",
    // whose `.length` is its arity, so it passes the guard below and then
    // fails to iterate). Require an own property first, which makes such a
    // name behave as "declares no allowed-tools" (FIX-972, same as FIX-943).
    const list = Object.hasOwn(perSkillAllowed, entry.name)
      ? perSkillAllowed[entry.name]
      : undefined;
    if (list && list.length > 0) {
      anyDeclared = true;
      for (const t of list) out.add(t);
    }
  }
  // If no active skill declared `allowed-tools`, treat as unrestricted.
  return anyDeclared ? Array.from(out) : undefined;
}
