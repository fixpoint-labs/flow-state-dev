/**
 * A coding run's checkout and branch belong to one organization.
 *
 * One person working in two organizations, on one host, with no tenant
 * header: the run record is kept per user and organization by the framework,
 * but the filesystem and git keep nothing per anything, so unless the
 * organization is in the place and the branch, the second organization's run
 * opens the first one's tree and pushes to its branch. Drop the organization
 * segment and the test shares one checkout.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runTopic } from "../src";
import { harnessTaskId } from "../src/workspace";
import { FIXED_BOARD, PHASE, claimHost, cleanUpHosts, messageOf } from "./claim-host";

afterAll(cleanUpHosts);

const ISSUE = "FIX-1";
const TASK_ID = harnessTaskId(ISSUE, PHASE);
const TOPIC = runTopic(FIXED_BOARD, ISSUE, PHASE);

describe("one person, two organizations, one host", () => {
  it("gives each organization its own checkout, branch and run record", async () => {
    const lab = claimHost({ mode: "fixed", script: [{ commits: 1 }, { commits: 1 }] });

    await lab.seed({ ledgerId: FIXED_BOARD, id: TASK_ID, goal: "the feature", input: { issue: ISSUE, phase: PHASE } });
    const first = await lab.runAttempt(FIXED_BOARD, TASK_ID);
    expect(first.result.error, messageOf(first.result.error)).toBeUndefined();
    const inA = await lab.record(TOPIC);

    lab.inOrg("org_other");
    await lab.seed({ ledgerId: FIXED_BOARD, id: TASK_ID, goal: "the feature", input: { issue: ISSUE, phase: PHASE } });
    const second = await lab.runAttempt(FIXED_BOARD, TASK_ID);
    expect(second.result.error, messageOf(second.result.error)).toBeUndefined();
    const inB = await lab.record(TOPIC);

    const [a, b] = lab.seen;
    expect(b!.cwd, "the second organization's run was handed the first one's checkout").not.toBe(a!.cwd);
    // What sharing would cost: the first run's commit sitting in the second's tree.
    expect(existsSync(join(a!.cwd, "call1-0.txt"))).toBe(true);
    expect(existsSync(join(b!.cwd, "call1-0.txt"))).toBe(false);

    expect(inA?.branch).toBeTruthy();
    expect(inB?.branch, "both organizations' runs push one branch").not.toBe(inA?.branch);
    // Each organization reads its own record, naming its own place.
    expect(inA?.workspacePath).toBe(a!.cwd);
    expect(inB?.workspacePath).toBe(b!.cwd);
  }, 60_000);
});

// A record whose branch is not a run's name is not adopted: the run derives a
// fresh name, and a fresh name is only safe once reserved, or it can land in
// another run's tree. Drop the reservation for this case and no name is reserved.
describe("a run whose record names a branch that is not a run's name", () => {
  it("reserves the fresh name it derives instead of taking it unchecked", async () => {
    const reserved: string[] = [];
    const lab = claimHost({
      mode: "fixed",
      script: [{ commits: 1 }],
      workspace: (host) => ({
        ...host,
        reserve: (answer, request) => {
          reserved.push(request.branch);
          return host.reserve!(answer, request);
        },
      }),
    });
    const stale = "conductor/t0/feature-board/fix-1--implement";

    await lab.seed({ ledgerId: FIXED_BOARD, id: TASK_ID, goal: "the feature", input: { issue: ISSUE, phase: PHASE } });
    await lab.putRecord(TOPIC, {
      attempt: 0,
      taskId: TASK_ID,
      workspacePath: join(lab.dir, "checkouts", "t0", "feature-board", "fix-1--implement"),
      branch: stale,
      outcome: "failed",
    });
    const { result } = await lab.runAttempt(FIXED_BOARD, TASK_ID);
    expect(result.error, messageOf(result.error)).toBeUndefined();

    const branch = (await lab.record(TOPIC))?.branch;
    expect(branch).not.toBe(stale);
    expect(reserved, "the fresh name was taken without reserving it").toContain(branch);
  }, 60_000);
});
