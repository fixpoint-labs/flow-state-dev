/** Hears the end of the maker's turns: a build whose turn ended without a game has failed, and its version says so. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { conversationIn, isMaker } from "./mixin";
import { turnOf } from "../ui/rules";
import { editGame, readGames, resources } from "./store";

export const turnEnded = handler({
  name: "gameDesignTurnEnded",
  inputSchema: z.object({ status: z.string(), requestId: z.string() }).passthrough(),
  outputSchema: z.object({}),
  resources,
  execute: async (input, ctx) => {
    if (!isMaker(ctx)) return {};
    const conversation = conversationIn(ctx);
    // The build this turn had, and one opened for this conversation that the maker never read.
    const conversations = [turnOf({ conversation, request: input.requestId }), conversation];
    const why = input.status === "completed" ? "Game Maker stopped without a working game." : "Game Maker couldn't finish. If it keeps happening, check the model key in Settings.";
    for (const game of await readGames(ctx)) if (game.versions.some((one) => one.state === "building" && conversations.includes(one.conversation))) await editGame(ctx, game.id, () => [{ do: "fail", conversations, why }]);
    return {};
  },
});
