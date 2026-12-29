/**
 * FIX-3353 POC, experimental: does a plugin kit's fill of a `teammates` slot reach the Pull Request
 * workstream, which today is built before the plugin's kit is merged? And who drops a review the
 * operator's account posted, with one GitHub account and with two?
 *
 * Needs `slot.patch` applied (see README.md). Run from the repository's root:
 *   pnpm tsx specs/issues/FIX-3353/poc/slot-to-workstream/run.mts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const key of Object.keys(process.env)) if (key.startsWith("FSDEV_")) delete process.env[key];
const { defineKit, handler } = await import("../../../../../packages/core/src/index.ts");
const { actOutputSchema, milestoneInputSchema, WORKSTREAM_FLOW } = await import("../../../../../packages/workstreams/src/index.ts");
const { screenRefusal } = await import("../../../../../packages/workforce/src/subscriptions/screens.ts");
const { githubTrustedReviewersScreen } = await import("../../../../../packages/workforce/src/service-flows/github/trusted-reviewers.ts");
const { openTeammates } = await import("../../../../../packages/teammates/host.mts");

const problems: string[] = [];
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}`);
  if (!ok) problems.push(name);
};

const review = handler({ name: "poc-reviewer", inputSchema: milestoneInputSchema, outputSchema: actOutputSchema, execute: async () => "reviewed" });
const plugin = (name: string) =>
  defineKit({
    name,
    requires: [{ kitName: "teammates", slots: { pullRequestReviewer: "teammates.pullRequestReviewer" } }] as never,
    contributes: () => ({ "teammates.pullRequestReviewer": [review] }) as never,
    install: () => ({ flows: [] }),
  })();

const scratch = mkdtempSync(join(tmpdir(), "fix-3353-"));
let n = 0;
const open = async (kits: unknown[]) => {
  const at = join(scratch, String(++n));
  execFileSync("git", ["init", "-q", join(at, "repo")]);
  const state = await openTeammates({ store: join(at, "t.sqlite"), model: "test/scripted", userId: "alice", workdir: join(at, "repo"), runsRoot: join(at, "runs"), scriptedHarnessStepMs: 50, kits: kits as never });
  try {
    return (await state.getRuntime()).registry.get(WORKSTREAM_FLOW) !== undefined;
  } finally {
    await (state as unknown as { dispose?: () => Promise<void> }).dispose?.();
  }
};
try {
  check("filled: the workstream flow is served", await open([plugin("reviewer-one")]), true);
  check("unfilled: no workstream flow", await open([]), false);
  const two = await open([plugin("reviewer-one"), plugin("reviewer-two")]).then(() => "started", (error: Error) => error.message);
  check("two fills: refused, naming both", two, 'one plugin reviews pull requests, and kit "reviewer-one" and kit "reviewer-two" both would: turn one off.');

  // Who drops a review `operator` posted: the two screens the task's own follow runs, as shipped.
  const event = { kind: "review", threads: ["github:acme/api", "github:acme/api#7"], object: { id: "review:1", version: 1 }, sender: { id: "operator", name: "operator", role: "member" }, title: "", text: "", labels: [] } as never;
  const entry = (self: string) => ({ provider: "github", thread: "github:acme/api#7", screens: [{ screen: "custom", name: "github-reviewers" }], followRev: 2, hearsClose: true, outsiders: true, self, userId: "alice", orgId: "o" }) as never;
  const list = (reviewers: string[]) =>
    githubTrustedReviewersScreen({ reviewers: () => reviewers, token: () => "t", fetch: (async () => new Response(JSON.stringify({ permission: "admin" }))) as never }).screen(event, entry("agent"), {} as never);
  check("one account: the own screen drops it", screenRefusal("own", event, entry("operator"), { trustedBots: [] }) ?? "heard", "the subscriber's own action");
  check("two accounts: the own screen passes it", screenRefusal("own", event, entry("agent"), { trustedBots: [] }) ?? "heard", "heard");
  check("two accounts, nobody listed: the list screen drops it", (await list([])) ?? "heard", '"operator" isn\'t a trusted reviewer');
  check("two accounts, the operator listed: heard", (await list(["operator"])) ?? "heard", "heard");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(problems.length === 0 ? "PASS" : `FAIL: ${problems.join(", ")}`);
process.exit(problems.length === 0 ? 0 : 1);
