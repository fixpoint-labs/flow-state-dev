/** Which model decides what a passage means: one of the team's own, and not the one the document was written on when there is another. */
import type { ModelResolver } from "@flow-state-dev/core/types";

/** The types of work asked for in turn, small and quick first. Settings chooses the model behind each, and one left empty is the team's. */
const WORK = ["intent/utility", "intent/reason", "intent/chat"];

/** A model's own name, whatever route it is reached by, how its version is written, and the date some makers put behind it. */
const nameOf = (model: string): string => model.split(/[/:]/).at(-1)!.replaceAll(".", "-").replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");

/** `writer` comes from the screen, so it is only compared. When every type of work runs on it, the team's model decides, and the screen says so. */
export function pickStamper(writer: string, { resolveId }: Pick<ModelResolver, "resolveId">): { model: string; same: boolean } {
  const team = resolveId("intent/chat");
  const wrote = nameOf(writer.startsWith("intent/") ? team : writer);
  const other = WORK.map((work) => resolveId(work)).find((model) => nameOf(model) !== wrote);
  return other === undefined ? { model: team, same: true } : { model: other, same: false };
}
