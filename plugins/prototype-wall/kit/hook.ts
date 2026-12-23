/** Hears the end of every turn: a builder that stopped without pinning its version has failed it, and the wall says so. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { builderIn, conversationIn } from "./mixin";
import { turnOf } from "../ui/rules";
import { editWall, resources } from "./store";

export const turnEnded = handler({
  name: "prototypeWallTurnEnded",
  inputSchema: z.object({ status: z.string(), requestId: z.string() }).passthrough(),
  outputSchema: z.object({}),
  resources,
  execute: async (input, ctx) => {
    const builder = builderIn(ctx);
    if (builder !== undefined) {
      const why = input.status === "completed" ? `${builder.name} stopped without a prototype.` : `${builder.name} couldn't finish.`;
      const here = conversationIn(ctx);
      // The build this turn had, and one opened in this conversation that its builder never read.
      await editWall(ctx, () => [turnOf(here, input.requestId), here].map((conversation) => ({ do: "fail", conversation, why })));
    }
    return {};
  },
});
