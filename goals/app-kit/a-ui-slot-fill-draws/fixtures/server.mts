/**
 * The goal's host: a kit that declares a UI slot, one plugin kit per fill
 * named in `GOAL_FILLS`, each with its own entry under `ui/`, started the way
 * an app host starts: `buildUiFills` at start, `serveUiFills` installed, the
 * built page served from `GOAL_STATIC`. Restarting it with another
 * `GOAL_FILLS` builds the fills again and leaves the page as it was.
 *
 * It signs its callers in by the page's cookie, as an app served off loopback
 * does: a fill's `import()` presents that cookie, and no body or header.
 */
import { defineKit, slot } from "@flow-state-dev/core";
import { createFlowState } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";
import { buildUiFills, serveUiFills } from "@flow-state-dev/app/host";
import { uiSlotValue } from "@flow-state-dev/app/kit";

const goalApp = defineKit({ name: "goal-app", slots: { panels: slot.keyed(uiSlotValue) }, install: () => ({ flows: [] }) });

const plugin = (fill: string) =>
  defineKit({
    name: `${fill}-plugin`,
    requires: [goalApp],
    contributes: () => ({ [goalApp.slots.panels]: { [fill]: { entry: `./ui/${fill}.tsx`, title: `The ${fill} panel` } } }),
    install: () => ({ flows: [] }),
  })();

const kits = [goalApp(), ...process.env.GOAL_FILLS!.split(",").map(plugin)];
const fills = await buildUiFills(kits, process.env.GOAL_OUT!, { root: import.meta.url });
const served = serveUiFills(fills);
const flowState = createFlowState({
  kits: [...kits, served.kit],
  adapters: [served.adapter],
  resolvePrincipal: ({ request }) => {
    const who = /(?:^|;\s*)goal-session=([^;]+)/.exec(request?.headers.get("cookie") ?? "")?.[1];
    return who === undefined ? null : { userId: who, orgId: "goal-org" };
  },
});
await serve(flowState, { host: "127.0.0.1", port: Number(process.env.GOAL_PORT), staticDir: process.env.GOAL_STATIC! });
console.log(`goal host serving ${fills.listed.length} fills`);
