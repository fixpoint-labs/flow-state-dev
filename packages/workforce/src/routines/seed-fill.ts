/**
 * The seed of the app's declared routines, as Workforce's `requestFinished`
 * fill on every worker flow its kit installs: a user who only talks to a
 * worker gets the app's routines, as a roster request seeds them.
 *
 * It runs once the request has ended and its status is final, so it never
 * holds the status back or decides it (spend does that, on the request-end
 * list). The seed writes a routine only when it is missing or changed, so a
 * later request writes nothing. A failure is rescued and written to the
 * request's log, as every `requestFinished` fill's is; it never fails the
 * request and is never sent to the Error Reporter.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { WorkerInstallation } from "../workers/installation";
import { WORKER_ID_STATE_KEY } from "../workers/keys";
import { seedDeclaredRoutines } from "./routines";
import { routineSeedOptionsOf } from "./routines-options";

/** The fill on `installation`'s worker flows. A request outside a worker session (no worker named) seeds nothing. */
export function routineSeedFill(installation: WorkerInstallation): BlockDefinition<any, any> {
  return handler({
    name: "workforce-seed-routines",
    inputSchema: z.unknown(),
    outputSchema: z.object({}),
    resources: installation.resources,
    execute: async (_input, ctx) => {
      if (typeof ctx.session.state[WORKER_ID_STATE_KEY] !== "string") return {};
      await seedDeclaredRoutines(ctx, installation, routineSeedOptionsOf(installation));
      return {};
    }
  });
}
