// ../../plugins/my-work/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "my-work",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "my-work": { title: "My Work", icon: "briefcase", entry: ui("office.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
