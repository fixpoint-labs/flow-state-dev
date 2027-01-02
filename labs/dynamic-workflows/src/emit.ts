/**
 * Config → TypeScript source: the same sequencer `compileWorkflow` builds, written out as code a
 * person can read, commit, and later take over by hand. Values stay data (`runtime.input({...})`),
 * so the emitted file means exactly what the config means; a test runs both and compares.
 */
import type { Catalog } from "./compile";
import { checkWorkflow } from "./compile";
import type { Step } from "./spec";

export interface EmitOptions {
  /** Import path of the module exporting `catalog`. */
  catalogModule: string;
  /** Import path of this lab's `compile` module (for `runtime` and `workflowStateSchema`). */
  runtimeModule: string;
  /** Exported constant name. Default: the workflow name in camelCase. */
  exportName?: string;
}

const lit = (v: unknown) => JSON.stringify(v);
const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : lit(k));

export function emitWorkflowSource(raw: unknown, catalog: Catalog, options: EmitOptions): string {
  const spec = checkWorkflow(raw, catalog);
  const name = spec.name;

  const chain = (steps: Step[], path: string, indent: string): string =>
    steps
      .map((step, i) => {
        const at = `${path}${i}`;
        const nested = (sub: Step[], tail: string) =>
          `sequencer({ name: ${lit(`${name}/${at}-${tail}`)}, inputSchema: z.any() })${chain(sub, `${at}-${tail}.`, `${indent}  `)}`;
        let out: string;
        if ("block" in step) out = `\n${indent}.step(runtime.input(${lit(step.input)}), catalog.${step.block})`;
        else if ("if" in step)
          out = step.else
            ? `\n${indent}.branch({\n${indent}  then: [same, runtime.when(${lit(step.if)}), ${nested(step.then, "then")}],\n${indent}  else: [same, always, ${nested(step.else, "else")}]\n${indent}})`
            : `\n${indent}.stepIf(runtime.when(${lit(step.if)}), ${nested(step.then, "then")})`;
        else if ("parallel" in step)
          out = `\n${indent}.parallel({\n${Object.entries(step.parallel)
            .map(([k, branch]) => `${indent}  ${key(k)}: ${nested(branch, k)}`)
            .join(",\n")}\n${indent}})`;
        else if ("forEach" in step) out = `\n${indent}.forEach(runtime.items(${lit(step.forEach)}), ${nested(step.do, "each")})`;
        else
          out = `\n${indent}.tap(runtime.loopStart(${lit(at)}))\n${indent}.doUntil(runtime.loopDone(${lit(at)}, ${lit(step.loop.until)}, ${step.loop.max}), ${nested(step.do, "loop")})`;
        return step.as ? `${out}\n${indent}.tap(runtime.save(${lit(step.as)}))` : out;
      })
      .join("");

  const output = spec.output === undefined ? "" : `\n  .map(runtime.input(${lit(spec.output)}))`;
  return `/**
 * Generated from the workflow config "${name}"${spec.description ? `: ${spec.description}` : "."}
 * Regenerate from the config, or take it over: edit this file by hand and drop the config.
 */
import { sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { catalog } from ${lit(options.catalogModule)};
import { runtime, workflowStateSchema } from ${lit(options.runtimeModule)};

const same = (v: unknown) => v;
const always = () => true;

export const ${options.exportName ?? camel(name)} = sequencer({ name: ${lit(name)}, inputSchema: z.any(), stateSchema: workflowStateSchema })
  .tap(runtime.start)${chain(spec.steps, "", "  ")}${output};
`;
}
