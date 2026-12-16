/**
 * The draft card's data item type: what Plugin Builder's turn puts in the conversation when a draft
 * is ready to show. Its data is the draft's name and scope only ({@link PluginDraftValue});
 * everything the card draws after *Show the change* comes from the guarded stage and preview, never
 * from the item. Shared by the server that emits it (`server/plugin-builder.ts`) and the renderer
 * that draws it (`PluginDraftCard`), with Plugin Builder's worker id, by which the conversation
 * that filed a task for it draws the task's card there too.
 */

/** The `data` item type the draft card is drawn for. */
export const PLUGIN_DRAFT_DATA_TYPE = "teammates:plugin-draft";

/** Plugin Builder's worker id on the built-in team. */
export const PLUGIN_BUILDER_WORKER = "teammates.plugin-builder";

/** A draft card's data, as `offerPluginDraft` emits it: the draft's name (its folder under `data/.plugin-drafts/`) and its scope. */
export interface PluginDraftValue {
  readonly draft: string;
  readonly scope: "user" | "folder";
}
