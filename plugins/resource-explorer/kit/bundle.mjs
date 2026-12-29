// ../../plugins/resource-explorer/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", sidebars: "teammates.sidebars" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "resource-explorer",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "resource-explorer": { title: "Resource Explorer", icon: "archive", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.sidebars]: { "resource-explorer": { title: "Resource Explorer", icon: "archive", opens: "resource-explorer", entry: ui("main-list.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
