/** What this run proves is `goal.md` beside this file. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineResource, handler } from "@flow-state-dev/core";
import type { JsonObject } from "@flow-state-dev/core/types";
import { createExecutionContext } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

// The flow declares no model; clear pinned overrides so the resolver doesn't throw.
stripIntentOverrides();

const spine = defineResource({ scope: "session", stateSchema: z.object({}).passthrough(), default: {} });
const makeFlow = () =>
  defineFlow({
    kind: "resource-cas-goal",
    actions: { run: { inputSchema: z.string(), block: handler({ name: "noop", resources: { spine }, execute: () => "ok" }) } },
  })();

/**
 * The fields each context writes, each a DIFFERENT field: a same-field race passes
 * under a value-only design that never merges. Expectations derive from this table.
 */
const WRITERS = [
  { requestId: "req_a", field: "claimedBy", value: "worker-a" },
  { requestId: "req_b", field: "note", value: "in progress" },
  { requestId: "req_c", field: "attempts", value: 3 },
] as const;

await goal("resource-concurrency › it two contexts patching one resource both land", { model: "n/a", issue: "FIX-992" })
  .it("three concurrent contexts each patch a different field, and the durable row keeps all three", async ({ scratch, check, equal, evidence, defer }) => {
    const file = join(scratch, "goal.db");
    defer(() => rmSync(scratch, { recursive: true, force: true }));
    const stores = createSQLiteStores({ filename: file });

    // Every context is built BEFORE any writes, so all hold the same pre-race view: a race, not a sequence.
    const contexts = await Promise.all(
      WRITERS.map((w) =>
        createExecutionContext({ orgId: DEFAULT_ORG_ID, flow: makeFlow(), actionName: "run", requestId: w.requestId, sessionId: "sess_goal", userId: "user_goal", stores }),
      ),
    );
    await Promise.all(
      contexts.map((ctx, i) => (ctx.resources.spine as { patchState(u: JsonObject): Promise<void> }).patchState({ [WRITERS[i]!.field]: WRITERS[i]!.value })),
    );

    // The DURABLE row, through a fresh connection: a context's cache can look right while the row lost a field.
    stores.close();
    const reopened = createSQLiteStores({ filename: file });
    const row = await reopened.resourceState.get("session", "sess_goal", "spine");
    reopened.close();
    if (!check("row", row !== undefined, "no live resource row after three concurrent patches")) return;

    const state = row!.state as Record<string, unknown>;
    for (const w of WRITERS) equal(w.field, state[w.field], w.value, `field "${w.field}" written by ${w.requestId} (a lost write)`);
    // The independent witness: three committed writes to a new key leave it at version 3.
    equal("version", row!.version, WRITERS.length, "the row's version, one per committed patch");
    evidence(`${WRITERS.length} contexts each patched a different field of "spine" on one SQLite file; the reopened row is ${JSON.stringify(state)} at version ${row!.version}`);
  })
  .run();
