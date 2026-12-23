/**
 * `@flow-state-dev/teammates/kit`: `teammates`, its UI slots, filled only by a kit that requires it (`sidebars`: one of its own on the left
 * rail; `sections`: a section of the default sidebar; `sectionItems`, keyed `<section>/<item>`: an item that may name the sheet it opens;
 * `sheets`; `replyButtons`: under each reply, beside Copy; `panelTabs`: a tab of the right panel, every teammate's or one `worker`'s;
 * `workerSettings`: a part of the *Hire* and *Edit teammate* forms; a fill's props are in `src/components/fill-props.ts`), `coder`, and
 * `teammatesSidebar`, which fills `sections` with the built-in ones. Teammates draws every section's frame. An app withholds a built-in
 * with `teammatesSidebar().without(teammates.slots.sections, key)`.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, slot } from "@flow-state-dev/core";
import { uiSlotValue, uiSlotValueWith } from "@flow-state-dev/app/kit";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { z } from "zod";
import { configSchema } from "./server/config-schema.ts";
export type { TeammatesLinks, TeammatesPanelTabProps, TeammatesReplyButtonProps, TeammatesSheetProps, TeammatesWorkerSettingsProps } from "./src/components/fill-props.ts";

/**
 * Teammates' kit. Its `config` is Teammates' settings, `.flow-state/settings.json` → `teammates`
 * (`server/config-schema.ts`, read by `server/kit.ts`). Sidebars, sections and panel tabs go lowest `order`
 * first, unordered ones last in install order. The default sidebar (the team) is Teammates' own and
 * always first; the rail shows only once there is something beside it.
 */
export const teammates = defineKit({
  name: "teammates",
  config: configSchema,
  slots: {
    sidebars: slot.keyed(uiSlotValueWith({ title: z.string().min(1), order: z.number().optional() })),
    sections: slot.keyed(uiSlotValueWith({ title: z.string().min(1), order: z.number().optional() })),
    sectionItems: slot.keyed(uiSlotValueWith({ opens: z.string().min(1).optional() })),
    sheets: slot.keyed(uiSlotValue),
    replyButtons: slot.keyed(uiSlotValue),
    panelTabs: slot.keyed(uiSlotValueWith({ title: z.string().min(1), order: z.number().optional(), worker: z.string().min(1).optional() })),
    workerSettings: slot.keyed(uiSlotValueWith({ order: z.number().optional() })),
  },
  install: () => ({ flows: [] }),
});

/** A built-in fill's module: the source beside `kit.mts` in a checkout, its build beside `dist/kit.mjs` in an install. */
const fill = (name: string, folder = "sidebar-fills") => join(dirname(fileURLToPath(import.meta.url)), "src", folder, `${name}${import.meta.url.endsWith(".mts") ? ".ts" : ".js"}`);
/** The default sidebar's built-in sections, by the public key an app withholds one by: the team list, and the teammates that hand no work on. */
export const BUILT_IN_SECTIONS = Object.freeze({
  workers: { title: "Team", order: 10, entry: fill("workers") },
  contributors: { title: "Experts", order: 20, entry: fill("contributors") },
});

/** Fills `teammates`' sections with {@link BUILT_IN_SECTIONS}. */
export const teammatesSidebar = defineKit({
  name: "teammates-sidebar",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.sections]: { ...BUILT_IN_SECTIONS } }),
  install: () => ({ flows: [] }),
});

// FIX-3295 D1.
/** The coding part of the teammate forms: which coders a teammate can hand work to. An app without coding leaves it out: `coder().without(teammates.slots.workerSettings, "coder")`. */
export const coder = defineKit({
  name: "coder",
  requires: [teammates, harnesses],
  contributes: () => ({ [teammates.slots.workerSettings]: { coder: { title: "Can hand coding to", order: 10, entry: fill("coders", "coder-fills") } } }),
  install: () => ({ flows: [] }),
});
