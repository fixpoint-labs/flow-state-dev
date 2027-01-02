/**
 * Whether a worker can keep routines of its own, read off its settings. A
 * leaf, so the roster view reads it without the routine blocks.
 */
import { ROUTINE_VERBS, ROUTINES_MIXIN } from "./keys";

/**
 * Whether `settings` give a worker the tool that saves a routine: its `tools`
 * name it, or, with no `tools`, its `mixins` pick the routines tools. A written
 * `tools` line is the whole grant, as a turn reads it, so a pick beside one
 * gives nothing.
 */
export function managesRoutines(settings: Readonly<Record<string, unknown>>): boolean {
  const { tools, mixins } = settings;
  if (tools !== undefined) return Array.isArray(tools) && tools.includes(ROUTINE_VERBS.save);
  const picked = (mixins as Record<string, unknown> | null | undefined)?.[ROUTINES_MIXIN.name];
  return Array.isArray(picked) && picked.includes(ROUTINES_MIXIN.preset);
}
