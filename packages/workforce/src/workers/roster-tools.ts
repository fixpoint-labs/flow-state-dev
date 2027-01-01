/**
 * Hiring and firing from a conversation: `hire` and `fire`, the roster
 * flow's own `hire` and `fire` blocks (`hire-blocks.ts`) as a worker's tools.
 *
 * They write the roster of the user talking to the worker, through the same
 * blocks the user's own Hire form and Fire button run, so a hire is checked
 * exactly as the form's is (the flow's schema, a key-shaped value, the app's
 * listed models) and shows on the roster once written. What the tools add in
 * front of the write:
 *
 * - **Only on the user's own turn.** A turn a delivered event, a worker's
 *   message, a routine or a task started can't hire or fire: text read there
 *   could ask for one, and nobody could answer an approval there. The same
 *   mark gates the standing-rule tools.
 * - **Checks first.** Every check the write makes, and an id already on the
 *   roster (or one not there, for a fire), refuses with the reason.
 * - **Each waits for the user's approval**, a stock `user_approval`. A hire
 *   names its id, flow and tools, and what may run for it: its coding agent
 *   (`harness:`) and the workers it can hand tasks to. The user's own turn can hold text the worker
 *   read (a fetched page, a file) that asks for one, so their message starting
 *   the turn is not enough. A fire can't be taken back. Reject throws out of
 *   the tool before the write. Without durable execution there is nobody to
 *   ask, so both refuse.
 *
 * Its one preset, `tools`, carries both. It is on, so a worker whose
 * `tools:` line names `hire` or `fire` gets it, and a worker with no line gets
 * it only by picking it in its own file:
 *
 * ```yaml
 * mixins:
 *   hireWorkers: [tools]
 * ```
 */
import { defineMixin, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { ALL_DELEGATES } from "../delegates/delegate-keys";
import { isUserTurn } from "../standing-rules/user-turn-read";
import { availableModels, createWorkerHireBlocks, checkedHire, type HireChecks } from "./hire-blocks";
import type { WorkerInstallation } from "./installation";
import { WORKERS_RESOURCE } from "./keys";

/** The mixin's name, as a worker file names it. */
const HIRE_WORKERS_MIXIN = "hireWorkers";

/** Refuse unless the user's own message started this turn. */
function refuseUnasked(ctx: BlockContext, verb: string): void {
  if (!isUserTurn(ctx)) {
    throw new Error(`A worker is ${verb} only on a turn the user's own message started; this one can't. Nothing was written.`);
  }
}

/** What the user is asked before a hire: the worker as `settings` would make it, its coding agent and delegates included. */
export function hireQuestion(id: string, flow: string, settings: Readonly<Record<string, unknown>>): string {
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
  const except = list(settings.delegatesExcept);
  const delegates =
    settings.delegates === ALL_DELEGATES
      ? `every worker${except.length === 0 ? "" : ` except ${except.join(", ")}`}`
      : list(settings.delegates).filter((worker) => !except.includes(worker)).join(", ");
  const harness = typeof settings.harness === "string" ? `, running ${settings.harness}` : "";
  const tools = Array.isArray(settings.tools) ? ` with tools ${settings.tools.join(", ")}` : "";
  return `Hire worker "${id}" on flow "${flow}"${harness}${tools}${delegates === "" ? "" : `, handing tasks to ${delegates}`}?`;
}

/**
 * `hire` and `fire` over `installation`, as the mixin `hireWorkers`.
 * `checks` is what the roster's own hire is checked against: pass the app's
 * `hire` config, the same the kit gives the roster flow.
 */
export function hireWorkersMixin(installation: WorkerInstallation, checks: HireChecks = {}) {
  const blocks = createWorkerHireBlocks(installation, checks);

  // Every check the write makes, before it: a refusal names the reason, and nothing is written.
  const checkHire = handler({
    name: "workforce-hire-check",
    inputSchema: blocks.hire.inputSchema,
    outputSchema: z.void(),
    resources: { ...installation.resources },
    execute: async (input, ctx) => {
      refuseUnasked(ctx, "hired");
      const worker = checkedHire(installation, input, checks, await installation.ownSkills(ctx, input.skills ?? []));
      if ((await ctx.resources[WORKERS_RESOURCE].getOptional(input.id)) !== undefined) {
        throw new Error(`"${input.id}" is already on the user's roster. Pick another id. Nothing was written.`);
      }
      // The user's turn can hold text the worker read (a page, a file) that asks for this hire: the user says yes to each.
      if (ctx.suspend === undefined) {
        throw new Error("This server can't ask the user to approve, and a worker is hired only on their yes. Nothing was written.");
      }
      const { flow, settings } = worker;
      await ctx.suspend({
        reason: "user_approval",
        message: hireQuestion(input.id, flow, settings),
        data: { worker: input.id, flow, tools: settings.tools ?? null, harness: settings.harness ?? null, delegates: settings.delegates ?? null, delegatesExcept: settings.delegatesExcept ?? null },
        allow: ["approve", "reject"]
      });
    }
  });

  const confirmFire = handler({
    name: "workforce-fire-confirm",
    inputSchema: blocks.fire.inputSchema,
    outputSchema: z.void(),
    resources: { ...installation.resources },
    execute: async (input, ctx) => {
      refuseUnasked(ctx, "fired");
      if (ctx.suspend === undefined) {
        throw new Error("This server can't ask the user to approve, and a worker is fired only on their yes. Nothing was written.");
      }
      if (installation.standardWorker(input.id) !== undefined) {
        throw new Error(`"${input.id}" is a standard worker, which nobody can fire: its files are changed by editing its folder. Nothing was written.`);
      }
      if ((await ctx.resources[WORKERS_RESOURCE].getOptional(input.id)) === undefined) throw new Error(`No worker "${input.id}" on the user's roster. Nothing was written.`);
      await ctx.suspend({ reason: "user_approval", message: `Fire worker "${input.id}"?`, data: { worker: input.id }, allow: ["approve", "reject"] });
    }
  });

  const hire = sequencer({
    name: "hire",
    description:
      "Hire a worker of the user's own: `id` is a short lowercase slug, `flow` the flow it runs on " +
      "(`agent` when omitted), `description` one line on what it does, `instructions` its guidance, and `settings` the keys its " +
      "file would declare (such as `model` and `tools`). Only when the user asks for one. Everything is checked first, and a " +
      "refusal says why; then the user approves it before it is written. Never pass an API key.",
    inputSchema: blocks.hire.inputSchema,
    outputSchema: blocks.hire.outputSchema
  })
    .tap(checkHire)
    .step(blocks.hire);

  const fire = sequencer({
    name: "fire",
    description: "Fire one of the user's own workers, by its id, once the user approves it. A worker the files declare can't be fired.",
    inputSchema: blocks.fire.inputSchema,
    outputSchema: blocks.fire.outputSchema
  })
    .tap(confirmFire)
    .step(blocks.fire);

  // Read each turn, beside the tools: the models a hire can name, so the model picks from them rather than guessing.
  const hireModels = (): Record<string, string> => {
    const models = availableModels(checks);
    if (models === undefined) return {};
    return {
      hireModels:
        models.length === 0
          ? "No model can be named on a hire now: leave `settings.model` out, and the worker runs on its flow's default."
          : `The models a hire can name in \`settings.model\` now: ${models.join(", ")}. Leave it out and the worker runs on its flow's default.`
    };
  };

  return defineMixin({
    name: HIRE_WORKERS_MIXIN,
    resources: { ...installation.resources },
    presets: { tools: { tools: [hire, fire], context: [hireModels] }, default: ["tools"] }
  });
}
