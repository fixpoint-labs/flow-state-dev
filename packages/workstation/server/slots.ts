/**
 * The slots a plugin fills to add to Workstation's page, as the `workstation` kit declares them (`kit.mts`).
 * What each component is drawn with is in `src/components/fill-props.ts`. Workstation draws the frame
 * around every one: a page's title, a section's header and fold, a sheet.
 *
 * Pages, sidebars, sections, content tabs, panel tabs, result sections and worker settings go lowest `order` first, the unordered ones last in
 * install order. The left rail's tabs, for pages and sidebars, stand in one order after the built-in lists, until the user moves one.
 */
import { slot } from "@flow-state-dev/core";
import { uiSlotValue, uiSlotValueWith } from "@flow-state-dev/app/kit";
import { z } from "zod";
import { TAB_ICONS } from "./tab-icons.ts";

const placed = { title: z.string().min(1), order: z.number().optional() };

/** What a tab or a reply's button, drawn as an icon alone, takes: one of Workstation's own icons, by name; without one, the title's first letter. */
const icon = z.enum(TAB_ICONS).optional();

/** The name of a view of the plugin's own, as the page calls it. */
const view = z.string().regex(/^[^/\s]+\/[^/\s]+$/, 'name a view as "<flow>/<view>"');

/**
 * What a plugin offers to mention: what its items are called together, the page that opens one (its `itemId`), and two
 * user views. `find` takes `{ words }`, empty for the most recent, and answers a few `{ id, title }`; `read` takes `{ id }`
 * and answers `{ title, text }`. Their flow holds only resources marked `userVisible` (`mentions.ts`).
 */
export const mentionSchema = z.object({ title: z.string().min(1), page: z.string().min(1), find: view, read: view });

/** What a page and a sidebar share: each has a tab on the left rail. */
const tab = {
  ...placed,
  icon,
  /** What the tab counts as waiting on the user: a view of the plugin's own, `<flow>/<view>`, that takes no input and answers a number. */
  waiting: view.optional(),
};

/** The kit's slots, by name. */
export const slots = {
  /** A screen of the plugin's own in the main area. It has a tab unless it says `rail: false` or a sidebar `opens` it. */
  pages: slot.keyed(uiSlotValueWith({ ...tab, rail: z.boolean().optional() })),
  /** A list panel of the plugin's own; `opens` is the page picking its tab opens too, the two sharing that tab. */
  sidebars: slot.keyed(uiSlotValueWith({ ...tab, opens: z.string().min(1).optional() })),
  /** A section of the default sidebar, *Direct Reports*. */
  sections: slot.keyed(uiSlotValueWith(placed)),
  /** An item under a section, keyed `<section>/<item>`, that may open a `page`, or a sheet (`opens`). */
  sectionItems: slot.keyed(uiSlotValueWith({ opens: z.string().min(1).optional(), page: z.string().min(1).optional() })),
  /** A sheet over what is open, that another screen opens by its key. */
  sheets: slot.keyed(uiSlotValue),
  /**
   * A tab over a teammate's main area, beside its conversation: for the teammates on one worker `flow`, for one
   * `worker`, or for every teammate. With `first`, which needs one of the two, the teammate opens on it.
   */
  contentTabs: slot.keyed(uiSlotValueWith({ ...placed, flow: z.string().min(1).optional(), worker: z.string().min(1).optional(), first: z.boolean().optional() })),
  /** In each reply's toolbar, beside Copy, drawn as its icon with its words in a tip. */
  replyButtons: slot.keyed(uiSlotValueWith({ icon })),
  /** A tab of the right panel, every teammate's or one `worker`'s. */
  panelTabs: slot.keyed(uiSlotValueWith({ ...placed, icon, worker: z.string().min(1).optional() })),
  /** A kind of item the user can mention in a conversation with @, and find in ⌘K. It draws nothing. */
  mentions: slot.keyed(mentionSchema),
  /** A section of a task's sheet, between its result and its steps. */
  resultSections: slot.keyed(uiSlotValueWith(placed)),
  /** A part of the *Hire a teammate* and *Edit teammate* forms, for a teammate's setting. */
  workerSettings: slot.keyed(uiSlotValueWith({ order: z.number().optional() })),
};
