/** What this plugin is called where the server keeps it. */

/** The flow's kind: every group chat is a conversation on it. */
export const KIND = "group-chat";
/** The teammate the chats belong to. It passes messages on and never answers one. */
export const HOST = "group-chat.host";
/** What starts the id of every message a chat sends to a teammate, so an answer to one is told apart from all others without a read. */
export const SENT = "gc_";
