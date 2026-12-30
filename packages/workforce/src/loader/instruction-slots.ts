/**
 * A worker's instruction slots: the places its `WORKER.md` declares
 * (`instructionSlots:`, slot name to a one-line title) that kits and plugins
 * fill with short lines. Each filled slot is drawn after the worker's own
 * instructions, under its title, one line per fill naming who gave it. A slot
 * nothing fills draws nothing, so a worker's prompt is unchanged until a kit
 * or a plugin adds to it.
 *
 * Pure: no `node:fs`.
 */
import type { AuthoredEntry } from "@flow-state-dev/core";
import type { WorkerManifest } from "../manifest";
import type { InstructionFill } from "./read-instruction-fill";
import { segmentNameProblem } from "@flow-state-dev/core/helpers";
import { parseInlineMapping } from "@flow-state-dev/orchestration/internal";

/** The `WORKER.md` key that declares a worker's instruction slots. */
const INSTRUCTION_SLOTS_KEY = "instructionSlots";

/** What a worker reads under each filled slot's title, before the fills. */
const HOW_TO_READ =
  "These lines come from the kits and plugins installed here, each named. Follow them, and when asked where one came from, name the kit or plugin.";

/**
 * A worker's declared slots, in the order its file gives them.
 *
 * @throws Naming the worker, when the key is not a map of valid slot names to one-line titles.
 */
function declaredSlots(worker: WorkerManifest): [string, string][] {
  const raw = worker.declared[INSTRUCTION_SLOTS_KEY];
  if (raw === undefined) return [];
  // The frontmatter reader leaves a flow-style map (`{ workers: "…" }`) as its text.
  const declared = typeof raw === "string" ? (parseInlineMapping(raw) ?? raw) : raw;
  const where = `worker "${worker.id}": \`${INSTRUCTION_SLOTS_KEY}:\``;
  if (typeof declared !== "object" || declared === null || Array.isArray(declared)) {
    throw new Error(`${where} is a map of slot name to its title.`);
  }
  return Object.entries(declared).map(([name, title]) => {
    const problem = segmentNameProblem(name);
    if (problem !== undefined) throw new Error(`${where} "${name}" is not a slot name (${problem}): lowercase letters, digits and single inner hyphens.`);
    if (typeof title !== "string" || title.trim().length === 0 || /[\r\n]/.test(title.trim())) {
      throw new Error(`${where} slot "${name}" needs a one-line title.`);
    }
    return [name, title.trim()];
  });
}

/**
 * Each worker with its filled slots drawn after its instructions, and its
 * `instructionSlots:` key taken off what it declares (the slots are read here,
 * never handed on as a setting).
 *
 * A fill for a worker not on the roster (an app that leaves that worker out)
 * is skipped, with one warning line. A fill for a slot its worker does not
 * declare, and a malformed declaration, is a problem: the install fails,
 * naming it.
 */
export function withInstructionSlots(
  workers: readonly WorkerManifest[],
  fills: readonly AuthoredEntry<InstructionFill>[],
  problems: string[],
  warn: (line: string) => void = (line) => console.warn(`[workforce] ${line}`),
): WorkerManifest[] {
  const slotsOf = new Map<string, Map<string, string>>();
  const refused = new Set<string>();
  for (const worker of workers) {
    try {
      slotsOf.set(worker.id, new Map(declaredSlots(worker)));
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      problems.push(err.message);
      refused.add(worker.id);
      slotsOf.set(worker.id, new Map());
    }
  }

  const byWorker = new Map<string, Map<string, AuthoredEntry<InstructionFill>[]>>();
  for (const fill of fills) {
    const { worker, slot } = fill.value;
    const slots = slotsOf.get(worker);
    if (slots === undefined) {
      warn(`${fill.author} fills slot "${slot}" of worker "${worker}", which is not on this roster; skipped.`);
      continue;
    }
    // A refused declaration is already the one problem for this worker.
    if (refused.has(worker)) continue;
    if (!slots.has(slot)) {
      const declared = [...slots.keys()].map((name) => `"${name}"`);
      problems.push(
        `${fill.author} fills slot "${slot}" of worker "${worker}", which ${declared.length === 0 ? "declares no instruction slots" : `declares ${declared.join(", ")}`}.`,
      );
      continue;
    }
    const forWorker = byWorker.get(worker) ?? new Map<string, AuthoredEntry<InstructionFill>[]>();
    forWorker.set(slot, [...(forWorker.get(slot) ?? []), fill]);
    byWorker.set(worker, forWorker);
  }

  return workers.map((worker) => {
    if (!Object.hasOwn(worker.declared, INSTRUCTION_SLOTS_KEY)) return worker;
    const { [INSTRUCTION_SLOTS_KEY]: _slots, ...declared } = worker.declared;
    const sections = [...(slotsOf.get(worker.id) ?? [])].flatMap(([name, title]) => {
      const given = byWorker.get(worker.id)?.get(name) ?? [];
      if (given.length === 0) return [];
      return [`## ${title}\n\n${HOW_TO_READ}\n\n${given.map(({ author, value }) => `- From ${author}: ${value.text}`).join("\n")}`];
    });
    const body = sections.length === 0 ? worker.body : [worker.body, ...sections].filter((part) => part.trim().length > 0).join("\n\n");
    return { ...worker, declared, body };
  });
}
