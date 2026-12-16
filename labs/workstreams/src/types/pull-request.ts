/**
 * Pull request: pushed, in review, feedback handled, CI green, merged. Every gate is a check
 * against GitHub, so nothing here asks an agent or the owner. Done is the merge, read from GitHub.
 */
import { defineWorkstreamType } from "../define-type";
import type { GitHubView } from "../github";

export type PrInput = { branch: string };
type Services = { github: GitHubView };

export const pullRequest = defineWorkstreamType<PrInput, Services>({
  type: "pull-request",
  phases: [
    {
      name: "pushed",
      gate: { check: ({ input, services }) => (services.github.findPr(input.branch) ? { pass: true, why: "PR open" } : { pass: false, why: "no PR yet" }) },
      work: ({ input }) => [{ goal: `Push ${input.branch} and open a draft PR`, action: { kind: "push-and-open-pr" } }]
    },
    {
      name: "in-review",
      gate: {
        check: ({ input, services }) => {
          const pr = services.github.findPr(input.branch);
          return pr && !pr.draft && pr.reviewed ? { pass: true, why: "reviewed" } : { pass: false, why: "waiting for a review" };
        }
      },
      work: () => [{ goal: "Mark ready and request review", action: { kind: "mark-ready", reviewers: ["matt"] } }]
    },
    {
      name: "feedback",
      gate: {
        check: ({ input, services }) => {
          const open = services.github.openThreads(input.branch).length;
          return { pass: open === 0, why: `${open} open threads` };
        }
      },
      work: ({ input, services }) =>
        services.github.openThreads(input.branch).map((thread) => ({ goal: `Answer review thread ${thread}`, action: { kind: "resolve-thread", thread } }))
    },
    {
      name: "ci",
      gate: { check: ({ input, services }) => ({ pass: services.github.checks(input.branch) === "green", why: `checks ${services.github.checks(input.branch)}` }) },
      work: ({ reason }) => (reason === "checks-failed" ? [{ goal: "Fix the failing check", action: { kind: "push-fix" } }] : [])
    },
    {
      name: "merged",
      gate: { check: ({ input, services }) => (services.github.findPr(input.branch)?.merged ? { pass: true, why: "merged" } : { pass: false, why: "not merged" }) }
    }
  ],
  done: [{ check: ({ input, services }) => (services.github.findPr(input.branch)?.merged ? { pass: true, why: "merged" } : { pass: false, why: "not merged" }) }],
  back: [
    { on: "new-review-comment", to: "feedback" },
    { on: "checks-failed", to: "ci" }
  ]
});
