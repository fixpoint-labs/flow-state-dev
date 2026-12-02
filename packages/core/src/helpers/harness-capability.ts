/**
 * The capability a harness package exports beside its agent block: the host's
 * opt-in for running that harness in-process, shared so every harness's
 * capability has the same shape.
 */
import type { GeneratorTool } from "../blocks/generator";
import { defineCapability } from "../capability/define-capability";

/**
 * A capability named `name` whose one `tools` preset (on by default) exposes
 * `agent` to a generator. It declares no session state: the conversation a run
 * continues belongs to the host. The agent's declared resources are promoted
 * onto the capability, since a preset tool does not register its own on the
 * flow.
 */
export function harnessAgentCapability<const TName extends string>(name: TName, agent: GeneratorTool) {
  const resources = { ...agent.declaredResources };
  return defineCapability({
    name,
    ...(Object.keys(resources).length > 0 ? { resources } : {}),
    presets: {
      tools: { tools: [agent] },
      default: ["tools"],
    },
  });
}
