/**
 * Config → sequencer. `checkWorkflow` refuses a config that can't run (unknown block, a `$steps`
 * read of a name not saved earlier, a name saved twice); `compileWorkflow` turns a checked config
 * into an ordinary sequencer built with the same DSL a person writes by hand: `.step`, `.stepIf`,
 * `.branch`, `.parallel`, `.forEach`, `.doUntil`. So a compiled workflow is a real block: it nests,
 * its catalog blocks' resources bubble, and the DevTool shows its steps.
 *
 * The compiled sequencer keeps `$input`, `$steps` and loop counts in its own sequencer state. Nested
 * sequencers (branches, loop bodies) declare no state, so `ctx.sequencer` still reaches the top one.
 */
import { sequencer } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Condition, type Step, type WorkflowSpec, workflowSpecSchema } from "./spec";
import { readRef, refsInCondition, refsInMapping, resolve, type Scope, test } from "./values";

/** The blocks a config may name, by key. A config can't run anything else. */
export type Catalog = Readonly<Record<string, BlockDefinition<any, any>>>;

export const workflowStateSchema = z.object({
  input: z.unknown().default(null),
  steps: z.record(z.unknown()).default({}),
  loops: z.record(z.number()).default({})
});
type WorkflowState = z.infer<typeof workflowStateSchema>;

/** Parse a config and check it against a catalog. Throws one error listing every problem. */
export function checkWorkflow(raw: unknown, catalog: Catalog): WorkflowSpec {
  const spec = workflowSpecSchema.parse(raw);
  const problems: string[] = [];
  const saved = new Set<string>();
  const readsKnown = (refs: string[], where: string) => {
    for (const r of refs) {
      const name = r.match(/^\$steps\.([^.]+)/)?.[1];
      if (r === "$steps") problems.push(`${where}: read a saved step by name ($steps.<name>)`);
      else if (name !== undefined && !saved.has(name)) problems.push(`${where}: reads "${r}" before any step saves "${name}"`);
    }
  };
  const save = (as: string | undefined, where: string, inIteration: boolean) => {
    if (as === undefined) return;
    if (inIteration) problems.push(`${where}: can't save "as: ${as}" inside forEach/loop; each pass would overwrite it`);
    else if (saved.has(as)) problems.push(`${where}: "${as}" is already saved by an earlier step`);
    saved.add(as);
  };
  const walk = (steps: Step[], at: string, inIteration: boolean) =>
    steps.forEach((step, i) => {
      const where = `${at}[${i}]`;
      if ("block" in step) {
        if (!Object.hasOwn(catalog, step.block)) problems.push(`${where}: no block "${step.block}" in the catalog (has: ${Object.keys(catalog).join(", ")})`);
        readsKnown(refsInMapping(step.input), where);
      } else if ("if" in step) {
        readsKnown(refsInCondition(step.if), where);
        walk(step.then, `${where}.then`, inIteration);
        if (step.else) walk(step.else, `${where}.else`, inIteration);
      } else if ("parallel" in step) {
        for (const [key, branch] of Object.entries(step.parallel)) walk(branch, `${where}.parallel.${key}`, inIteration);
      } else if ("forEach" in step) {
        readsKnown([step.forEach], where);
        walk(step.do, `${where}.do`, true);
      } else {
        walk(step.do, `${where}.do`, true);
        readsKnown(refsInCondition(step.loop.until), where);
      }
      save(step.as, where, inIteration);
    });
  walk(spec.steps, "steps", false);
  readsKnown(refsInMapping(spec.output), "output");
  if (problems.length > 0) throw new Error(`workflow "${spec.name}" can't run:\n  ${problems.join("\n  ")}`);
  return spec;
}

/** Fields a compiled workflow keeps in its sequencer state. */
const stateOf = (ctx: BlockContext) => {
  const ref = ctx.sequencer;
  if (!ref) throw new Error("a compiled workflow step ran outside its workflow sequencer");
  return ref as unknown as { state: WorkflowState; patchState(p: Partial<WorkflowState>): Promise<unknown>; setStateRecord(f: string, k: string, v: unknown): Promise<boolean> };
};
/** What refs see at this point of the run. Exported for emitted source. */
export const scopeAt = (value: unknown, ctx: BlockContext): Scope => {
  const s = stateOf(ctx).state;
  return { value, input: s.input, steps: s.steps };
};
/** The helpers compiled and emitted workflows call. */
export const runtime = {
  start: async (value: unknown, ctx: BlockContext) => void (await stateOf(ctx).patchState({ input: value, steps: {}, loops: {} })),
  input: (mapping: Parameters<typeof resolve>[0]) => (value: unknown, ctx: BlockContext) => resolve(mapping, scopeAt(value, ctx)),
  when: (condition: Condition) => (value: unknown, ctx: BlockContext) => test(condition, scopeAt(value, ctx)),
  items: (ref: string) => (value: unknown, ctx: BlockContext) => {
    const items = readRef(ref, scopeAt(value, ctx));
    if (!Array.isArray(items)) throw new Error(`forEach "${ref}" is not an array`);
    return items;
  },
  save: (name: string) => async (value: unknown, ctx: BlockContext) => void (await stateOf(ctx).setStateRecord("steps", name, value)),
  loopStart: (id: string) => async (_value: unknown, ctx: BlockContext) => void (await stateOf(ctx).setStateRecord("loops", id, 0)),
  /** Stop when `until` holds or the loop has run `max` times. */
  loopDone: (id: string, until: Condition, max: number) => async (value: unknown, ctx: BlockContext) => {
    const n = (stateOf(ctx).state.loops[id] ?? 0) + 1;
    await stateOf(ctx).setStateRecord("loops", id, n);
    return test(until, scopeAt(value, ctx)) || n >= max;
  }
};

const same = (v: unknown) => v;
const always = () => true;

/**
 * Compile a config into a sequencer, checking it first. `name` overrides the sequencer's name (the
 * resource runner adds the version); nested sequencers are named under it.
 */
export function compileWorkflow(raw: unknown, catalog: Catalog, options: { name?: string } = {}) {
  const spec = checkWorkflow(raw, catalog);
  const name = options.name ?? spec.name;

  // The builder's generics track each step's output type; a config has none, so build untyped.
  const add = (seq: any, steps: Step[], path: string): any => {
    steps.forEach((step, i) => {
      const at = `${path}${i}`;
      const nested = (sub: Step[], tail: string) => add(sequencer({ name: `${name}/${at}-${tail}`, inputSchema: z.any() }), sub, `${at}-${tail}.`);
      if ("block" in step) seq = seq.step(runtime.input(step.input), catalog[step.block]);
      else if ("if" in step) {
        const then = nested(step.then, "then");
        seq = step.else
          ? seq.branch({ then: [same, runtime.when(step.if), then], else: [same, always, nested(step.else, "else")] })
          : seq.stepIf(runtime.when(step.if), then);
      } else if ("parallel" in step)
        seq = seq.parallel(Object.fromEntries(Object.entries(step.parallel).map(([key, branch]) => [key, nested(branch, key)])));
      else if ("forEach" in step) seq = seq.forEach(runtime.items(step.forEach), nested(step.do, "each"));
      else seq = seq.tap(runtime.loopStart(at)).doUntil(runtime.loopDone(at, step.loop.until, step.loop.max), nested(step.do, "loop"));
      if (step.as) seq = seq.tap(runtime.save(step.as));
    });
    return seq;
  };

  let seq = add(sequencer({ name, inputSchema: z.any(), stateSchema: workflowStateSchema }).tap(runtime.start), spec.steps, "");
  if (spec.output !== undefined) seq = seq.map(runtime.input(spec.output));
  return seq as BlockDefinition<z.ZodAny, z.ZodTypeAny>;
}
