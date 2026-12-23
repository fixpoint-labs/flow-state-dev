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

// ../../plugins/time-machine/ui/rules.ts
var NO_LINKS = { links: [], version: 0 };
var MOST_LINKS = 200;
var tie = (now, { failure, said }) => ({
  links: [...now.links.filter((link2) => link2.failure !== failure), ...said === null ? [] : [{ failure, said }]].slice(-MOST_LINKS),
  version: now.version + 1
});
var DAY = 864e5;
var MONTH = 30 * DAY;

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

// ../../plugins/time-machine/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "time-machine",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/time-machine": { opens: "time-machine/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "time-machine/main": { title: "Time Machine", entry: ui("time-sheet.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
