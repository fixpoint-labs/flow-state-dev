// ../../plugins/office-plant/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/office-plant/kit/main-screen.ts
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
function fills(...sets) {
  const all = {};
  for (const set of sets) {
    for (const [slot, given] of Object.entries(set)) {
      const had = all[slot];
      all[slot] = had === void 0 ? given : Array.isArray(had) && Array.isArray(given) ? [...had, ...given] : { ...had, ...given };
    }
  }
  return all;
}

// ../../plugins/office-plant/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "office-plant",
  requires: [TEAMMATES],
  contributes: (input) => fills(
    mainScreen(input, {
      slug: "office-plant",
      title: "Office Plant",
      icon: "list-checks",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("plant-sheet.tsx"), row: ui("launch.tsx") }
    }),
    // The plant stays in the sidebar beside a page too: it is the sign that something waits.
    hasPages(input) ? { [TEAMMATES.slots.sectionItems]: { "workers/office-plant": { page: "office-plant", entry: ui("launch.tsx") } } } : {}
  ),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
