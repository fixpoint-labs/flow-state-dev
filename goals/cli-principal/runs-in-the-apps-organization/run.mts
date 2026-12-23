/**
 * Goal check — `fsdev run` runs a seat in the app's own organization, so a
 * conversation started from the terminal is stored where the app's users can
 * see it.
 *
 * Real model, real path: `fsdev run support.general` in kitchen-sink over the
 * filesystem store (setup, which also grades its exit), then legs a–c over that one run: (a) the principal
 * the CLI recorded, (b) the run completed, (c) a zero-model read of the same
 * store. The store decides, not the transcript. See goal.md for the contract.
 * Built on the goal DSL (`goals/lib/goal.mts`).
 *
 * Needs kitchen-sink's host resolver (FIX-1500 PR-B). Before it, the run went
 * to the development organization — the FAIL this goal exists to turn.
 *
 * Run: pnpm tsx goals/cli-principal/runs-in-the-apps-organization/run.mts
 */
import { join } from "node:path";
import { createFilesystemStores } from "@flow-state-dev/engine/host";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { KITCHEN_SINK, loadFixture, readCapture, runFsdev } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

type Fixture = {
  seat: string;
  action: string;
  message: string;
  expect: { userId: string; orgId: string; from: string };
};

const fixture = loadFixture<Fixture>(import.meta.url);
const STORE = join(KITCHEN_SINK, ".flow-state", "data", "app");

await goal("cli-principal › it runs in the app's organization", { model: "kitchen-sink's configured model", issue: "FIX-1551" })
  .setup(({ scratch, check }) => {
    // A fresh conversation per run: the filesystem store keeps earlier runs'.
    const sessionId = `sess_goal_cli_${Date.now().toString(36)}`;
    const capturePath = join(scratch, "run.json");
    const exit = runFsdev({
      app: KITCHEN_SINK,
      flow: fixture.seat,
      action: fixture.action,
      input: { message: fixture.message },
      session: sessionId,
      capture: capturePath,
      env: { STORE_TYPE: "filesystem" },
    });
    check("exit", exit === 0, `fsdev run exited ${exit}`);
    return { sessionId, capture: readCapture(capturePath) };
  })
  .leg("a", "the CLI ran as the app's resolver named", ({ capture, equal, evidence }) => {
    // Who the run was, as the CLI recorded it.
    const principal = (capture.raw.command as { principal?: unknown } | undefined)?.principal;
    equal("principal", principal, fixture.expect, "command.principal");
    evidence(`principal ${JSON.stringify(principal)}`);
  })
  .leg("b", "the run completed", ({ capture, check }) => {
    check("completed", capture.result.success === true, `the run did not complete: ${JSON.stringify(capture.result.error ?? "unknown")}`);
  })
  .leg("c", "the store holds the conversation under the app's organization", async ({ sessionId, fail, check, evidence }) => {
    // The store decides. The same filesystem store kitchen-sink wrote through.
    const stores = createFilesystemStores({ rootDir: STORE, developmentOnly: true });
    const session = await stores.session.get(sessionId);
    evidence(`conversation ${sessionId} of ${session?.flowId ?? "nothing"} stored under ${session?.orgId ?? "nothing"} for ${session?.userId ?? "nobody"}; read from ${STORE} with no model`);
    if (session === undefined) {
      fail("stored", `no conversation ${sessionId} in the store at all`);
      return;
    }
    check("stored", session.flowId === fixture.seat, `conversation ${sessionId} belongs to ${JSON.stringify(session.flowId)}, not ${fixture.seat}`);
    if (session.orgId === DEFAULT_ORG_ID) {
      fail("stored", `conversation ${sessionId} was stored under the development organization ${DEFAULT_ORG_ID}`);
    } else {
      check("stored", session.orgId === fixture.expect.orgId, `conversation ${sessionId} was stored under ${JSON.stringify(session.orgId)}, not ${fixture.expect.orgId}`);
    }
  })
  .run();
