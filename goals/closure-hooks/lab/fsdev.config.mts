/**
 * The devteam, as the hooks closure's legs b and c serve it with `fsdev serve`.
 *
 * The devteam's own tree and `openLab`, with the Error Reporter on, and three
 * changes from its default profile, each for a leg:
 *
 * - **A coding run's ending is its task's ending.** `reviewChanges` is off,
 *   so a run that commits completes its task instead of waiting in Inbox for a
 *   review. Leg c needs a task that ends.
 * - **The coder throws when told to.** The scripted coder throws an error
 *   naming the marker when its brief carries `[throws:<marker>]`; every other
 *   run commits one file, as the devteam's stub does. Leg b draws the marker.
 * - **The reporter drafts nothing.** The Error Reporter's harness is a stub
 *   that returns a draft at once: leg b counts report rows and grades no draft,
 *   and no Claude Code account is needed.
 *
 * Its store is `CLOSURE_HOOKS_STORE`, a scratch file per run. Served with
 * `fsdev serve --config <this file>` from the devteam's folder (`../devteam.mts`).
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { handler } from "@flow-state-dev/core";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { harnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { commitScriptedWork, readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { LAB_TREE, labCoderWorkerId, openLab, readDevTeamTree } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { createBareRemote } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";

const STORE = process.env.CLOSURE_HOOKS_STORE;
if (STORE === undefined || STORE === "") throw new Error("CLOSURE_HOOKS_STORE names no store file");
mkdirSync(dirname(STORE), { recursive: true });

/** What a brief says to make the coder throw: `[throws:<marker>]`. */
const THROWS = /\[throws:([A-Za-z0-9-]+)\]/;

/** What a brief says to make the coder take a while first: `[slow:<seconds>]`. */
const SLOW = /\[slow:(\d+)\]/;

/** The scripted coder: waits when told to, throws on a planted brief, otherwise commits one file. */
async function coderRun(run: StubRun): Promise<void> {
  const slow = SLOW.exec(run.prompt);
  if (slow !== null) await new Promise((resolve) => setTimeout(resolve, Number(slow[1]) * 1000));
  const planted = THROWS.exec(run.prompt);
  if (planted !== null) throw new Error(`closure coder failed on purpose: ${planted[1]}`);
  await commitScriptedWork(run);
}

/** The reporter's harness: a draft at once, no model. Leg b counts rows and grades no draft. */
const draftingStub = (): HarnessBlock =>
  handler({
    name: "closure-drafting-stub",
    inputSchema: z.object({ prompt: z.string() }),
    execute: async () => ({
      source: "goal/stub",
      status: "completed",
      sessionId: null,
      url: null,
      dispatchedAt: Date.now(),
      outcome: "finished",
      finalMessage: '```json\n{"title":"stub draft"}\n```',
      usage: null,
      cost: null,
    }),
  }) as unknown as HarnessBlock;

const remote = createBareRemote("closure-hooks-storefront", { at: join(dirname(STORE), "storefront.git") });
const roster = await readDevTeamTree(LAB_TREE);

const lab = await openLab({
  stores: sqliteStores({ filename: STORE }),
  harnesses: [readyHarness(harnessStub({ duringRun: coderRun, finalMessage: "Done." }).slot)],
  runTimeoutMs: 60_000,
  workspace: { root: join(dirname(STORE), "runs"), remotes: { allow: ["file"] } },
  coderWorkerId: labCoderWorkerId(roster),
  reviewChanges: false,
  inventory: true,
  projects: [{ id: "storefront", title: "Storefront", brief: "The storefront.", repository: remote.url }],
  errorReporter: { harness: draftingStub, cwd: fileURLToPath(new URL("../../..", import.meta.url)) },
});

export default lab.state;
