/**
 * The draft card's data item type: what Plugin Manager's turn puts in the conversation when a draft
 * is ready to show. Its data is the draft's name and scope only (`{ draft, scope }`);
 * everything the card draws after *Show the change* comes from the guarded stage and preview, never
 * from the item. Shared by the server that emits it (`server/plugin-manager.ts`) and the renderer
 * that draws it (`PluginDraftCard`), with Plugin Manager's worker id, by which the conversation
 * that filed a task for it draws the task's card there too.
 */

/** The `data` item type the draft card is drawn for. */
export const PLUGIN_DRAFT_DATA_TYPE = "teammates:plugin-draft";

/**
 * The `data` item type the change card is drawn for: what Plugin Manager's turn puts in the
 * conversation to turn a plugin on or off or remove it, `{ plugin, scope, change }`, or to add one
 * from a git address, `{ change: "add", git }`, and nothing else.
 */
export const PLUGIN_CHANGE_DATA_TYPE = "teammates:plugin-change";

/** Plugin Manager's worker id on the built-in team. */
export const PLUGIN_MANAGER_WORKER = "teammates.plugin-manager";
