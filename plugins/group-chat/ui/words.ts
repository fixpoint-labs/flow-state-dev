/** What a chat's conversation holds besides the user's own lines: the kinds of its entries and what each carries. Types, not interfaces: an entry is stored as a plain record. */

/** What a teammate said, or why it said nothing. */
export const REPLY = "group-chat:reply";
export type Reply = {
  readonly by: string;
  readonly text: string;
  /** The message on the board this answers. */
  readonly message: string;
  /** Why there is no answer, when there is none. */
  readonly problem?: string;
  /** Who it was said to, when not to the user: another in the chat. */
  readonly to?: string;
  /** The tasks it started meanwhile. */
  readonly tasks?: readonly Started[];
  /** The task whose end it speaks about. */
  readonly after?: string;
  /** It could only talk, since a teammate's words brought it in. The user can still have it do the work. */
  readonly talked?: boolean;
};
/** A task a teammate started: `session` is the conversation that filed it. */
export type Started = { readonly session: string; readonly id: string; readonly title: string; readonly to: string };
/** Who was chosen to answer, and why each. Nobody is a choice too. */
export const PICKED = "group-chat:picked";
export type Picked = {
  readonly people: readonly { readonly id: string; readonly why: string }[];
  /** The user named them, so nothing was weighed. */
  readonly named?: boolean;
  /** Why nobody could be chosen, when the choice failed. */
  readonly problem?: string;
};
/** A line a teammate opened the chat with, instead of the user. */
export const OPENED = "group-chat:opened";
export type Opened = {
  readonly by: string;
  readonly text: string;
};
