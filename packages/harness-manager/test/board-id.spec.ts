/**
 * The board id the manager derives every run's checkout folder and branch
 * from — which ids it accepts, what it derives from them, and when it refuses.
 *
 * Two claims:
 *
 * 1. **A dotted board id is used as is.** `eng.feature.work` is accepted, and
 *    because nothing is translated it never shares a checkout or a branch with
 *    `eng-feature-work`, a name a board may already have. Ids that differ only
 *    in case shared before and still do: the derivation folds case, because a
 *    case-insensitive filesystem cannot tell them apart.
 * 2. **An id git cannot carry is refused when the manager is built**, naming
 *    it, before any row is claimed.
 */
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { handler } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { defineTaskCollection } from "@flow-state-dev/orchestration/tasks";
import { harnessManager } from "../src";
import { branchFor, checkoutPathFor, type RunLocation } from "../src/workspace";
import { seedRepo } from "./fixtures";

const CONFIG = { root: "/ws", sourceRepo: "/src", baseRef: "main" };
const ALICE = { orgId: "org_devforce_lab", userId: "u_devforce_lab" };

function derive(epic: string) {
  const location: RunLocation = { principal: ALICE, epic, issue: "FIX-1", phase: "implement" };
  return { checkout: checkoutPathFor(CONFIG.root, location), branch: branchFor(location) };
}

/** Git's own verdict on a branch name — the consumer the grammar answers to. */
function gitAcceptsBranch(branch: string): boolean {
  try {
    execFileSync("git", ["check-ref-format", "--branch", branch], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

describe("a dotted board id, used as is", () => {
  it("is accepted, and git accepts the branch it derives", () => {
    const { branch } = derive("eng.feature.work");
    expect(gitAcceptsBranch(branch)).toBe(true);
  });

  it("never shares a checkout or a branch with an id that differs other than in case", () => {
    // Built to collide under any translation of the dot.
    const ids = ["eng.feature.work", "eng-feature-work", "eng_feature_work", "eng.feature-work"];
    const derived = ids.map((id) => derive(id));
    expect(new Set(derived.map((d) => d.checkout)).size).toBe(ids.length);
    expect(new Set(derived.map((d) => d.branch)).size).toBe(ids.length);
  });

  it("shares with an id that differs only in case, as every id does", () => {
    expect(derive("Eng.Feature.Work")).toEqual(derive("eng.feature.work"));
  });
});

describe("an id git cannot carry is refused when the manager is built", () => {
  const sourceRepo = mkdtempSync(join(tmpdir(), "harness-manager-board-id-repo-"));
  seedRepo(sourceRepo);

  const build = (boardCollectionId: string) =>
    harnessManager({
      boardCollectionId,
      boardCollection: defineTaskCollection({
        id: "board-id-spec",
        scope: "org" as const,
        stateSchema: z.object({ issue: z.string(), phase: z.string() }),
      }),
      tenant: undefined,
      mode: { name: "implement", instructions: () => "go", doneWhen: { check: () => true } },
      workspace: localRepoWorkspaceHost({ root: join(tmpdir(), "harness-manager-board-id"), repo: sourceRepo, baseRef: "main" }),
      runTimeoutMs: 30_000,
      harness: () =>
        handler({
          name: "never-runs",
          inputSchema: harnessRunInputSchema,
          outputSchema: harnessRunHandleSchema,
          execute: async () => {
            throw new Error("a refused manager never runs");
          },
        }) as unknown as HarnessBlock,
    });

  const refused = [
    "x.lock",
    "x.LOCK",
    "eng.feature.lock",
    "a..b",
    ".a",
    "a.",
    "a/b",
    "a\\b",
    "..",
    "",
  ];

  for (const id of refused) {
    it(`refuses ${JSON.stringify(id)}, naming it`, () => {
      expect(() => build(id)).toThrow(`boardCollectionId "${id}"`);
    });
  }

  it("refuses exactly the ids git would refuse a branch for", () => {
    // The `.lock` pair is the case the grammar alone cannot see: the pattern
    // accepts `x.lock`, and git does not.
    for (const id of ["x.lock", "x.LOCK", "eng.feature.lock"]) {
      expect(gitAcceptsBranch(`conductor/${id.toLowerCase()}/leaf`), id).toBe(false);
    }
  });

  it("builds for a dotted board id and for an id accepted before", () => {
    expect(() => build("eng.feature.work")).not.toThrow();
    expect(() => build("devforce-tasks--t0--feature")).not.toThrow();
    // `.lock` is refused as an ending only, which is git's rule too.
    expect(() => build("a.lock.b")).not.toThrow();
    expect(gitAcceptsBranch(derive("a.lock.b").branch)).toBe(true);
  });
});
