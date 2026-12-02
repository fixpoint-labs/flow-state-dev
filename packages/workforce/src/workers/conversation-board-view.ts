// FIX-2946.
/**
 * One conversation's board as a user view on the roster flow: the rows its
 * board's `listTasks` lists, for a screen of that one conversation. That list
 * is the conversation ledger's rows and then the plan ledger's steps, as the
 * board's merged read (`withSteps`) lists them.
 *
 * It runs at user scope, so it needs no session of the conversation's and no
 * flow it runs on: the board is read across the user's sessions, narrowed to
 * that one in the store's query (`boardTasksIn`). A session the caller can't
 * reach answers an empty board. The read is heard on the owner's change
 * topic, so a row written from any session, one made after the screen opened
 * included, re-runs it.
 *
 * The client's handle is `conversationBoardViewRef` (`conversation-board-view-ref.ts`),
 * which holds no block.
 */
import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { listedTaskSchema, taskListEntriesOfBoard } from "@flow-state-dev/orchestration/internal";
import { z } from "zod";
import { boardTasksIn, CONVERSATION_LEDGER_ID, conversationLedgerResources } from "../conversation-board/ledger";
import { PLAN_LEDGER_ID, planLedgerResources } from "../conversation-board/plan";

const conversationBoardSchema = z.array(listedTaskSchema);
const conversationBoardInputSchema = z.object({ sessionId: z.string().min(1) });

/** The conversation board view, as {@link defineConversationBoardView} builds it. Import as a type in client code. */
export type ConversationBoardView = ViewDefinition<BlockDefinition<typeof conversationBoardInputSchema, typeof conversationBoardSchema>, "user">;

/**
 * The conversation board view: session `sessionId`'s board, its rows keyed by
 * task id, as its `listTasks` answers an unfiltered list. Install it in the
 * roster flow's `views`.
 */
export function defineConversationBoardView(): ConversationBoardView {
  return defineView({
    scope: "user",
    key: (task) => task.id,
    block: handler({
      name: "workforce-conversation-board",
      inputSchema: conversationBoardInputSchema,
      outputSchema: conversationBoardSchema,
      resources: { ...conversationLedgerResources, ...planLedgerResources },
      execute: async (input, ctx) =>
        taskListEntriesOfBoard([
          ...(await boardTasksIn(ctx, CONVERSATION_LEDGER_ID, input.sessionId)),
          ...(await boardTasksIn(ctx, PLAN_LEDGER_ID, input.sessionId))
        ])
    })
  });
}
