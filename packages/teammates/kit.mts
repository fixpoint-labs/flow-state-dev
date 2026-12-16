/**
 * `@flow-state-dev/teammates/kit`: `teammates`, whose `config` is Teammates' settings and whose UI slots are where a plugin adds to the screen
 * (`tabs`: a sidebar tab's title, order and body; `tabItems`, keyed `<tab>/<item>`: an item that may
 * name the sheet it opens; `sheets`), and `teammatesSidebar`, which fills `tabs` with the built-in
 * ones. Teammates draws every tab's frame. An app withholds a built-in with
 * `teammatesSidebar().without(teammates.slots.tabs, key)`; only a kit that requires `teammates` fills it.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, slot } from "@flow-state-dev/core";
import { uiSlotValue, uiSlotValueWith } from "@flow-state-dev/app/kit";
import { z } from "zod";
import { configSchema } from "./server/config-schema.ts";

/** What a tab's body is drawn with; items and sheets get no props. `collapsed`: the sidebar is its rail. */
export interface TeammatesTabProps {
  readonly collapsed: boolean;
}

/** What a worker panel tab's body is drawn with inside `TeammatePanel`. */
export interface TeammatesPanelTabProps {
  readonly workerId: string;
  readonly sessionId: string;
}

/** What a task review fill is drawn with inside a coding task's Review dialog and popup. */
export interface TeammatesTaskReviewProps {
  readonly taskId: string;
  readonly sessionId: string;
  /** Populate or append feedback into the Review dialog's "Request changes" box (present while waiting for review). */
  readonly onDraft?: (request: string) => void;
}

/**
 * Teammates' kit. Its `config` is Teammates' settings, `.flow-state/settings.json` → `teammates`
 * (`server/config-schema.ts`, read by `server/kit.ts`). Tabs go lowest `order` first, unordered
 * ones last in install order.
 */
export const teammates = defineKit({
  name: "teammates",
  config: configSchema,
  slots: {
    tabs: slot.keyed(uiSlotValueWith({ title: z.string().min(1), order: z.number().optional() })),
    tabItems: slot.keyed(uiSlotValueWith({ opens: z.string().min(1).optional() })),
    sheets: slot.keyed(uiSlotValue),
    panelTabs: slot.keyed(
      uiSlotValueWith({
        title: z.string().min(1),
        label: z.string().min(1).optional(),
        order: z.number().optional(),
        worker: z.string().min(1).optional(),
      }),
    ),
    taskReview: slot.keyed(
      uiSlotValueWith({
        title: z.string().min(1).optional(),
        order: z.number().optional(),
      }),
    ),
  },
  install: () => ({ flows: [] }),
});

/** A built-in fill's module: the source beside `kit.mts` in a checkout, its build beside `dist/kit.mjs` in an install. */
const fill = (name: string) => join(dirname(fileURLToPath(import.meta.url)), "src", "sidebar-fills", `${name}${import.meta.url.endsWith(".mts") ? ".ts" : ".js"}`);
/** The built-in tabs, by the public key an app withholds one by: the team list, and the teammates that hand no work on. */
export const BUILT_IN_TABS = Object.freeze({
  workers: { title: "Team", order: 10, entry: fill("workers") },
  contributors: { title: "Contributors", order: 20, entry: fill("contributors") },
});

/** Fills `teammates`' tabs with {@link BUILT_IN_TABS}. */
export const teammatesSidebar = defineKit({
  name: "teammates-sidebar",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.tabs]: { ...BUILT_IN_TABS } }),
  install: () => ({ flows: [] }),
});
