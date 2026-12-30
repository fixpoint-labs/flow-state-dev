// FIX-2946.
/**
 * The client's handle on the conversation board view: the roster flow's
 * address and the view's name, typed by the view through a type import. Holds
 * no block, so it is safe in a browser bundle.
 */
import { viewRef } from "@flow-state-dev/client";
import { CONVERSATION_BOARD_VIEW, ROSTER_FLOW } from "./keys";
import type { ConversationBoardView } from "./conversation-board-view";

/** One conversation's board, read across the user's sessions: `useView(conversationBoardViewRef, { sessionId })`. */
export const conversationBoardViewRef = viewRef<ConversationBoardView>(ROSTER_FLOW, CONVERSATION_BOARD_VIEW);
