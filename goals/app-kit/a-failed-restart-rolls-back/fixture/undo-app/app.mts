/**
 * An app on the app kit, for the goal check: one kit whose `config` is its
 * settings, a flow that answers what the server opened, and the kit's admin
 * flow, through which the page saves and restarts. Its start hook rejects a
 * title that starts with "bad", as an app's own check of a saved value would,
 * and every start when `UNDO_APP_FAIL_ALL` names a file that exists (a cause
 * that isn't the settings). Each start the hook sees is appended to
 * `UNDO_APP_STARTS`. It imports nothing from Teammates or fsdev.
 */
import { appendFileSync, existsSync } from "node:fs";
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import type { FlowInstance } from "@flow-state-dev/core";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";

export const undoKit = defineKit({
  name: "undo-app",
  config: z.object({ title: z.string().default("Notes") }).strict(),
  install: () => ({ flows: [] }),
});

/** The operator the goal signs every request in as: one person's loopback install. */
const OPERATOR = "goal";

function undoFlow(title: string) {
  return defineFlow({
    kind: "undo",
    actions: {
      info: {
        inputSchema: z.object({}).passthrough(),
        block: handler({ name: "info", inputSchema: z.object({}).passthrough(), execute: () => ({ title, pid: process.pid }) }),
      },
    },
  })();
}

/** What the server is built from: the folder `start` opened. */
interface Opened {
  settings: { title: string };
  dataRoot: string;
  admin(options: { operator: string }): { flow: FlowInstance; adapter: InboundTransportAdapter };
}

/** The server for an opened folder. */
export async function undoHost(opened: Opened): Promise<FlowState> {
  if (process.env.UNDO_APP_STARTS !== undefined) appendFileSync(process.env.UNDO_APP_STARTS, `${process.pid}\n`);
  if (process.env.UNDO_APP_FAIL_ALL !== undefined && existsSync(process.env.UNDO_APP_FAIL_ALL)) throw new Error("every start fails now");
  if (opened.settings.title.startsWith("bad")) throw new Error("this title is rejected");
  const admin = opened.admin({ operator: OPERATOR });
  return createFlowState({
    flows: [undoFlow(opened.settings.title), admin.flow],
    adapters: [admin.adapter],
    root: import.meta.url,
    dataRoot: opened.dataRoot,
    resolvePrincipal: () => ({ userId: OPERATOR, orgId: "goal-org" }),
  });
}
