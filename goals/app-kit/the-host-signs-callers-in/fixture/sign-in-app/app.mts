/**
 * Two apps on the app kit, for the goal check, built from `createAppCli` alone:
 * `fixed-app`, whose resolver answers one user whatever the request says (as
 * Workstation's does), and `open-app`, left on the framework's default resolver,
 * which takes the caller's `userId` from the body. Each serves a `notes` flow
 * whose `whoami` answers the principal it ran as and the server's pid, and the
 * kit's admin flow, whose `restart` exits 75 as a Settings save does. It
 * imports nothing from Workstation or fsdev.
 */
import { z } from "zod";
import { createAppCli } from "@flow-state-dev/app/host";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import type { FlowInstance } from "@flow-state-dev/core";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";

/** The one user `fixed-app`'s resolver answers: the operator the sign-in verified. */
export const OPERATOR = "operator";

const notesFlow = () =>
  defineFlow({
    kind: "notes",
    actions: {
      whoami: {
        inputSchema: z.object({}).passthrough(),
        block: handler({
          name: "whoami",
          inputSchema: z.object({}).passthrough(),
          execute: (_input, ctx) => ({ userId: ctx.user.identity.userId ?? null, pid: process.pid }),
        }),
      },
    },
  })();

/** What `start` hands the app: the folder it opened. */
interface Opened {
  dataRoot: string;
  admin(options: { operator: string }): { flows: readonly FlowInstance[]; adapter: InboundTransportAdapter };
}

/** Run the app named `app` on the kit; `fixed` gives it a resolver that answers {@link OPERATOR}. */
export function runApp(app: "fixed-app" | "open-app", fixed: boolean): void {
  const kit = defineKit({ name: app, config: z.object({}).strict(), install: () => ({ flows: [] }) });
  void createAppCli({
    app,
    kit,
    defaultFolder: `~/${app}`,
    start: (opened: Opened): FlowState => {
      const admin = opened.admin({ operator: OPERATOR });
      return createFlowState({
        flows: [notesFlow(), ...admin.flows],
        adapters: [admin.adapter],
        dataRoot: opened.dataRoot,
        ...(fixed ? { resolvePrincipal: () => ({ userId: OPERATOR, orgId: "goal-org" }) } : {}),
      });
    },
  }).run(process.argv);
}
