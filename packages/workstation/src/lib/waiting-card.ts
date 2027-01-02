/**
 * The `data` item a worker's turn writes to bring a waiting task's card into its reply, `{ taskId }` and nothing
 * else: what the card says, and whether it still waits, is the board's. Shared by the server that
 * writes it (`server/waiting-card.ts`) and the conversation, which draws the card there.
 */
export const WAITING_CARD_DATA_TYPE = "workstation:waiting-card";
