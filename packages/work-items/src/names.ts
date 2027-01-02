/**
 * The work item flow's address, for server and browser alike. Holds no block, so a browser
 * bundle can import it.
 */

/** The one flow that serves every work item. */
export const WORK_ITEM_FLOW = "work-item";
/** The org's live view of one item. */
export const WORK_ITEM_VIEW = "item";
/** The action that looks at an item's source again. */
export const LOOK_ACTION = "look";
/** The list of items. */
export const LISTED_ITEMS_VIEW = "items";
/** The most done, and the most observed, items one read of the list may ask for. */
export const MOST_LISTED = 1000;
/** The items a screen names, out of any list. */
export const NAMED_ITEMS_VIEW = "named";
/** What waits on the user: a list, and how many. Other screens read the pair by these names from any flow. */
export const NEEDS_YOU_VIEW = "needsYou";
export const NEEDS_YOU_COUNT_VIEW = "needsYouCount";
/** The user's tasks for items. */
export const ITEM_TASKS_VIEW = "tasks";
/** Where the user's talk with an item's orchestrator is. */
export const CONVERSATION_VIEW = "conversation";
/** Add an item by hand, and start it when asked. */
export const ADD_BY_HAND_ACTION = "create";
/** Make the item of something that's there at its source already, for the user. */
export const FOLLOW_ACTION = "follow";
