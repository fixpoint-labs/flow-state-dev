// ../../plugins/the-office/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/the-office/kit/main-screen.ts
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

// ../../plugins/the-office/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "the-office",
  requires: [TEAMMATES],
  contributes: (input) => mainScreen(input, {
    slug: "the-office",
    title: "The Office",
    icon: "briefcase",
    page: ui("main-page.tsx"),
    fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
