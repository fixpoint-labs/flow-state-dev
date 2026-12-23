/** The reply a button under it hands to the board. Both are built on their own, so it goes through the browser tab's own store. */
export interface HeldReply {
  readonly replyId: string;
  readonly workerId: string;
  /** The whole reply, in Markdown. */
  readonly text: string;
  /** What the user had marked in the page, if anything. */
  readonly picked: string;
}
const KEY = "evidence-board.reply";
export const hold = (reply: HeldReply): void => sessionStorage.setItem(KEY, JSON.stringify(reply));
/** The reply with this id, unless another was picked since or the tab is a new one. */
export function heldReply(replyId: string | undefined): HeldReply | undefined {
  const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as HeldReply | null;
  return kept !== null && kept.replyId === replyId ? kept : undefined;
}
