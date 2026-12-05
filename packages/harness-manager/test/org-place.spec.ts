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
