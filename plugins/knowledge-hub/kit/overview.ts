/** What every teammate knows of the hub: which topics it holds and the names of its notes, in a few lines. For the rest they ask the Librarian. */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { overview, readOverview } from "./store";

export const knowsHub = defineMixin({
  name: "knowledgeHub",
  resources: overview,
  presets: {
    default: ["covers"],
    covers: {
      context: (_input: unknown, ctx: unknown) => {
        const text = readOverview(ctx as BlockContext);
        return text === "" ? undefined : { knowledgeHub: text };
      },
    },
  },
});
