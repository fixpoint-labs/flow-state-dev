/**
 * The lab this goal serves: the Teammates lab's own host
 * (`packages/teammates/host.mts`) on the goal's copy of its workers, with every coding harness
 * the scripted one (two models each, its answer naming what it ran with), and
 * each request taken as the user it is signed in as (`signedInUser`), so a
 * second principal can post to the first one's session. The lab itself takes
 * every request as its own user. `fsdev dev --config` serves it.
 *
 * One harness more than the lab's: `claude-code-plan`, a scripted plan harness
 * (read-only, so each of its runs is a plan run). A run of it whose task names
 * `GOAL_DELEGATE_MARK` files one task from inside itself, as a coding run
 * splitting its work does: `GOAL_DELEGATE_ASK`, for the researcher, once the
 * file `GOAL_DELEGATE_GATE` exists (the driver writes it when the
 * conversation's pick has moved off the plan harness).
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { handler, sequencer } from "@flow-state-dev/core";
import { harnessRunInputSchema, type Harness, type HarnessFeeds } from "@flow-state-dev/core/harness";
import { scriptedHarness } from "@flow-state-dev/harness-manager";
import { filingConversationBoard } from "@flow-state-dev/workforce";
import { openTeammates } from "../../../packages/teammates/host.mts";
import { signedInUser } from "../lab.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`code-with lab: ${key} is unset`);
  return value;
};

/** The plan harness's id, as `fixtures/input.json` names it. */
const PLANNER = "claude-code-plan";
const STEP_MS = 200;

let delegated = false;
/** Files the researcher's task from inside the plan run that was asked to, once, when the gate opens. */
const fileBelow = handler({
  name: "goal-file-below",
  inputSchema: harnessRunInputSchema,
  outputSchema: z.unknown(),
  execute: async (input, ctx) => {
    const mark = process.env.GOAL_DELEGATE_MARK;
    if (mark === undefined || mark === "" || delegated || !input.prompt.includes(mark)) return {};
    delegated = true;
    for (const until = Date.now() + 120_000; !existsSync(need("GOAL_DELEGATE_GATE")); await new Promise((r) => setTimeout(r, 200))) {
      if (Date.now() > until) throw new Error("code-with lab: the delegate gate never opened");
    }
    const board = await filingConversationBoard(ctx as never);
    if (board === undefined) throw new Error("code-with lab: the plan run found no board to file on");
    await board.tasks.createTask({ title: "Hand the change on", goal: need("GOAL_DELEGATE_ASK"), assignee: need("GOAL_DELEGATE_TO") });
    return {};
  },
});

const scripted = scriptedHarness({ stepEveryMs: STEP_MS, reportsAs: PLANNER });
const planner: Harness = {
  id: PLANNER,
  label: "Claude Code (plan)",
  access: "read-only",
  agent: (feeds: HarnessFeeds) =>
    Object.assign(sequencer({ name: "goal-planner", inputSchema: harnessRunInputSchema }).tap(fileBelow).step(scripted.slot(feeds)), { enforcesAccess: ["read-only", "contained", "full"] }) as never,
  readiness: async () => ({ ready: true }),
  pass: [],
  models: async () => ({ status: "models", models: [1, 2].map((n) => ({ id: `${PLANNER}-m${n}`, label: `plan m${n}`, isDefault: n === 1 })) }),
};

const store = need("TEAMMATES_STORE");
mkdirSync(dirname(store), { recursive: true });

export default await openTeammates({
  store,
  model: process.env.TEAMMATES_MODEL ?? "openai/gpt-6-luna",
  userId: need("TEAMMATES_USER"),
  user: signedInUser,
  workdir: need("TEAMMATES_WORKDIR"),
  runsRoot: join(dirname(store), "teammates-runs"),
  tree: need("TEAMMATES_TREE"),
  scriptedHarnessStepMs: STEP_MS,
  moreHarnesses: [planner],
});
