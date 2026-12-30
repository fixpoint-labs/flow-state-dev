/**
 * The mixin a harness package exports beside its agent block: the host's
 * opt-in for running that harness in-process, shared so every harness's
 * mixin has the same shape.
 */
import type { ZodTypeAny } from "zod";
import type { GeneratorTool } from "../blocks/generator";
import { defineMixin } from "../mixin/define-mixin";

/**
 * A mixin named `name` whose one `tools` preset (on by default) exposes
 * `agent` to a generator. The flow registers the resources the agent declares,
 * as it does any static tool's, so the mixin declares none.
 *
 * `sessionStateSchema` is for a harness that keeps its conversation in the
 * flow's session. Without it the mixin declares no session state: the
 * conversation a run continues belongs to the host.
 */
export function harnessAgentMixin<const TName extends string, TSessionStateSchema extends ZodTypeAny | undefined = undefined>(
  name: TName,
  agent: GeneratorTool,
  sessionStateSchema?: TSessionStateSchema,
) {
  return defineMixin({
    name,
    sessionStateSchema,
    presets: {
      tools: { tools: [agent] },
      default: ["tools"],
    },
  });
}
