/**
 * The goal's host: the app kit's admin flow over the folder `GOAL_ROOT`, and
 * its keys route, served with the page built into `GOAL_STATIC`. `HOME` is
 * the run's own, so the user scope and the trust record are the goal's.
 *
 * It signs its callers in by the page's cookie, as an app served off
 * loopback does. The operator is `GOAL_OPERATOR`; anyone else is a second
 * principal the host signed in. `GOAL_DATA` is the app's data folder, where a
 * failed start is recorded.
 *
 * `GOAL_CONTROL=no-operator-check`: the host hands every signed-in caller the
 * operator's identity, so the flow's check can't tell them apart.
 */
import { appAdmin } from "@flow-state-dev/app/host";
import { createFlowState } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";

const operator = process.env.GOAL_OPERATOR!;
const control = process.env.GOAL_CONTROL === "no-operator-check";
const admin = appAdmin({ workingRoot: process.env.GOAL_ROOT!, operator, dataRoot: process.env.GOAL_DATA! });
const flowState = createFlowState({
  flows: [...admin.flows],
  adapters: [admin.adapter],
  resolvePrincipal: ({ request }) => {
    const who = /(?:^|;\s*)goal-session=([^;]+)/.exec(request?.headers.get("cookie") ?? "")?.[1];
    if (who === undefined) return null;
    return { userId: control ? operator : who, orgId: "goal-org" };
  },
});
await serve(flowState, { host: "127.0.0.1", port: Number(process.env.GOAL_PORT), staticDir: process.env.GOAL_STATIC! });
console.log("goal host serving the admin flow");
