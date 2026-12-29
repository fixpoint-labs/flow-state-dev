/**
 * The slots a plugin fills to add to Teammates, as the `teammates` kit declares them (`kit.mts`): its page's, and
 * the reviewers of the pull requests its coding tasks open.
 * What each component is drawn with is in `src/components/fill-props.ts`. Teammates draws the frame
 * around every one: a page's title, a section's header and fold, a sheet.
 *
 * Pages, sidebars, sections, content tabs, panel tabs and worker settings go lowest `order` first, the unordered ones last in
 * install order. The left rail's tabs, for pages and sidebars, stand in one order after the team's.
 */
import { slot, type AuthoredEntry } from "@flow-state-dev/core";
import { uiSlotValue, uiSlotValueWith } from "@flow-state-dev/app/kit";
import type { NamedPullRequestReviewer, PullRequestReviewer } from "@flow-state-dev/workforce";
import { z } from "zod";
import { TAB_ICONS } from "./tab-icons.ts";

const placed = { title: z.string().min(1), order: z.number().optional() };

/** What a tab drawn as an icon alone takes: one of Teammates' own icons, by name; without one, the title's first letter. */
const icon = z.enum(TAB_ICONS).optional();

/** What a page and a sidebar share: each has a tab on the left rail. */
const tab = {
  ...placed,
  icon,
  /** What the tab counts as waiting on the user: a view of the plugin's own, `<flow>/<view>`, that takes no input and answers a number. */
  waiting: z.string().regex(/^[^/\s]+\/[^/\s]+$/, 'name a view as "<flow>/<view>"').optional(),
};

/** The kit's slots, by name. */
export const slots = {
  /** A screen of the plugin's own in the main area. It has a tab unless it says `rail: false` or a sidebar `opens` it. */
  pages: slot.keyed(uiSlotValueWith({ ...tab, rail: z.boolean().optional() })),
  /** A list panel of the plugin's own; `opens` is the page picking its tab opens too, the two sharing that tab. */
  sidebars: slot.keyed(uiSlotValueWith({ ...tab, opens: z.string().min(1).optional() })),
  /** A section of the default sidebar. */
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
  /** Under each reply, beside Copy. */
  replyButtons: slot.keyed(uiSlotValue),
  /** A tab of the right panel, every teammate's or one `worker`'s. */
  panelTabs: slot.keyed(uiSlotValueWith({ ...placed, icon, worker: z.string().min(1).optional() })),
  /** The reviewers of the pull requests coding tasks open: filling it turns the Pull Request workstream on. Each is a block that reads a diff and returns a summary and findings, each with a priority; Teammates posts one review with what they all found. */
  pullRequestReviewer: slot.list(z.custom<PullRequestReviewer>((value) => typeof value === "object" && value !== null && typeof (value as { kind?: unknown }).kind === "string", { message: "a reviewer is a block" }), { authored: true }),
  /** A part of the *Hire a teammate* and *Edit teammate* forms, for a teammate's setting. */
  workerSettings: slot.keyed(uiSlotValueWith({ order: z.number().optional() })),
};

/** The reviewers `fills` add, in install order, each named for the plugin that adds it. */
export function pullRequestReviewersOf(fills: readonly AuthoredEntry<PullRequestReviewer>[]): NamedPullRequestReviewer[] {
  return fills.map((fill) => ({ name: `the ${/^kit "(.+)"$/.exec(fill.author)?.[1] ?? fill.author} plugin`, judge: fill.value }));
}
