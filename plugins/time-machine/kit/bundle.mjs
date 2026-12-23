// ../../plugins/time-machine/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/time-machine/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/time-machine/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";

// ../../plugins/time-machine/kit/links.ts
var NO_LINKS = { links: [], version: 0 };
var MOST_LINKS = 200;
var tie = (now, { failure, said }) => ({
  links: [...now.links.filter((link2) => link2.failure !== failure), ...said === null ? [] : [{ failure, said }]].slice(-MOST_LINKS),
  version: now.version + 1
});

// ../../plugins/time-machine/kit/store.ts
var key = z.string().min(1).max(200);
var linksSchema = z.object({ links: z.array(z.object({ failure: key, said: key })), version: z.number() });
var linkSchema = z.object({ failure: key, said: key.nullable() });
var resources = {
  timeMachine: defineResource({ scope: "user", flowIsolation: false, stateSchema: linksSchema, default: NO_LINKS })
};
var refOf = (ctx) => ctx.resources.timeMachine;
var readLinks = (ctx) => refOf(ctx).state;
var editLink = async (ctx, edit) => (
  // The write alone gives up after three tries.
  await retryOnConflict(
    () => updateStateWith(refOf(ctx), ((now) => {
      const state = tie(now, edit);
      return { state, result: state };
    }))
  )
);

// ../../plugins/time-machine/kit/flow.ts
var link = handler({
  name: "link",
  inputSchema: linkSchema,
  // The links after the change, so the window that made it needn't wait for its next read.
  outputSchema: linksSchema,
  resources,
  execute: async (input, ctx) => await editLink(ctx, input)
});
var show = defineView({
  scope: "user",
  description: "What the user tied each failure to.",
  block: handler({ name: "show", inputSchema: z2.object({}), outputSchema: linksSchema, resources, execute: (_input, ctx) => readLinks(ctx) })
});
var createFlow = () => defineFlow({ kind: "time-machine", actions: { link: { inputSchema: linkSchema, block: link } }, views: { show } })({ id: "time-machine" });

// ../../plugins/time-machine/kit/main-screen.ts
var MAIN_SCREEN_SLOTS = {
  pages: "teammates.pages",
  sidebars: "teammates.sidebars",
  sectionItems: "teammates.sectionItems",
  sheets: "teammates.sheets"
};
function hasPages(input) {
  const { hasSlot } = input;
  return hasSlot?.(MAIN_SCREEN_SLOTS.pages) ?? false;
}
function mainScreen(input, screen) {
  const { slug, title, icon, waiting, page, sidebar, fallback } = screen;
  if (!hasPages(input)) {
    return {
      [MAIN_SCREEN_SLOTS.sectionItems]: { [`workers/${slug}`]: { opens: `${slug}/main`, entry: fallback.row } },
      [MAIN_SCREEN_SLOTS.sheets]: { [`${slug}/main`]: { title, entry: fallback.sheet } }
    };
  }
  const tab = { title, ...icon === void 0 ? {} : { icon }, ...waiting === void 0 ? {} : { waiting } };
  if (sidebar === void 0) return { [MAIN_SCREEN_SLOTS.pages]: { [slug]: { ...tab, entry: page } } };
  return {
    [MAIN_SCREEN_SLOTS.pages]: { [slug]: { title, ...icon === void 0 ? {} : { icon }, entry: page } },
    [MAIN_SCREEN_SLOTS.sidebars]: { [slug]: { ...tab, opens: slug, entry: sidebar } }
  };
}

// ../../plugins/time-machine/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "time-machine",
  requires: [TEAMMATES],
  contributes: (input) => mainScreen(input, {
    slug: "time-machine",
    title: "Time Machine",
    icon: "history",
    page: ui("main-page.tsx"),
    fallback: { sheet: ui("time-sheet.tsx"), row: ui("launch.tsx") }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
