/**
 * The draft card's data item type: what Plugin Builder's turn puts in the conversation when a draft
 * is ready to show. Its data is the draft's name and scope only (`PluginDraftValue`,
 * `server/plugin-builder.ts`); everything the card draws after *Show the change* comes from the
 * guarded stage and preview, never from the item. Shared by the server that emits it and the
 * renderer that draws it.
 */

/** The `data` item type the draft card is drawn for. */
export const PLUGIN_DRAFT_DATA_TYPE = "teammates:plugin-draft";
