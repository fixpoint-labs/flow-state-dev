/**
 * The same three kinds of work as `../types/`, written as lifecycles. The PR's review loop is a
 * verdict now, with a cap; the owner's calls are `ask` verdicts the person answers.
 */
import type { GitHubActions, GitHubView } from "../github";
import { toPerson, back, done, lifecycle, next, phase } from "./define";

type Services = { github: GitHubView & GitHubActions };

const allChildrenDone = (children: readonly { done: boolean }[]) =>
  children.length === 0
    ? { verdict: "wait", reason: "child not opened yet" }
    : children.every((c) => c.done)
      ? { verdict: "children-done", reason: `${children.length}/${children.length} children done` }
      : { verdict: "wait", reason: `${children.filter((c) => c.done).length}/${children.length} children done` };

/** A feature on one branch, from first push to merge. Every phase works in the feature's worktree. */
export const feature = lifecycle<{ branch: string }, Services>({
  name: "feature",
  workspace: "shared",
  phases: [
    phase("implement", {
      work: ({ input, services: { github }, round, reason }) => {
        if (round === 1) return `opened draft #${github.pushAndOpenPr(input.branch)}`;
        const threads = github.openThreads(input.branch);
        for (const t of threads) github.resolveThread(input.branch, t);
        github.pushFix(input.branch);
        return `${reason}, so answered ${threads.length} threads, pushed a fix`;
      }
    }),
    phase("review", {
      work: ({ input, services: { github } }) => {
        if (github.findPr(input.branch)?.draft === false) return "still ready for review";
        github.markReady(input.branch, ["matt"]);
        return "marked ready, asked matt";
      },
      judge: ({ input, services: { github } }) => {
        if (!github.findPr(input.branch)?.reviewed) return { verdict: "wait", reason: "waiting for a review" };
        const open = github.openThreads(input.branch).length;
        return open > 0 ? { verdict: "changes", reason: `${open} open threads` } : { verdict: "approve", reason: "no open threads" };
      },
      verdicts: { approve: next(), changes: back("implement", { maxRounds: 3 }) }
    }),
    phase("ci", {
      judge: ({ input, services: { github } }) => {
        const c = github.checks(input.branch);
        return c === "pending" ? { verdict: "wait", reason: "checks pending" } : { verdict: c, reason: `checks ${c}` };
      },
      verdicts: { green: next(), red: back("implement", { maxRounds: 3 }) }
    }),
    phase("merged", {
      judge: ({ input, services: { github } }) =>
        github.findPr(input.branch)?.merged ? { verdict: "merged", reason: "merged" } : { verdict: "wait", reason: "not merged" },
      verdicts: { merged: done() }
    })
  ],
  // A review comment while the PR is past review: back to review, which sends it to implement.
  on: { "new-review-comment": back("review", { maxRounds: 3 }) }
});

export const issueLifecycle = lifecycle<{ problem: string; branch: string }, Services>({
  name: "issue",
  phases: [
    phase("triage", {
      judge: ({ input }) => (input.problem ? { verdict: "clear", reason: input.problem } : { verdict: "ask", reason: "what is the problem?" }),
      verdicts: { clear: next() }
    }),
    phase("fix", {
      spawn: ({ input }) => [{ lifecycle: "feature", title: `PR: ${input.problem}`, input: { branch: input.branch } }],
      judge: ({ children }) => allChildrenDone(children),
      verdicts: { "children-done": next() }
    }),
    phase("verify", {
      judge: ({ children }) => (children.every((c) => c.done) ? { verdict: "verified", reason: "fix merged" } : { verdict: "unfixed", reason: "no merged fix" }),
      verdicts: { verified: done(), unfixed: back("fix", { maxRounds: 1 }) }
    })
  ]
});

export const projectLifecycle = lifecycle<{ objective: string; issues: { problem: string; branch: string }[] }, Services>({
  name: "project",
  phases: [
    phase("objective", {
      judge: ({ input }) => ({ verdict: "ask", reason: `Is this the objective? ${input.objective}` }),
      verdicts: { agreed: next(), rejected: done() }
    }),
    phase("run", {
      spawn: ({ input }) => input.issues.map((i) => ({ lifecycle: "issue", title: i.problem, input: i })),
      judge: ({ children }) => allChildrenDone(children),
      verdicts: { "children-done": next() }
    }),
    phase("objective-met", {
      judge: ({ children }) =>
        children.every((c) => c.done) ? { verdict: "ask", reason: "Every issue is done. Is the objective met?" } : { verdict: "wait", reason: "issues still open" },
      verdicts: { met: done(), "not-met": toPerson("Which issue is missing?") }
    })
  ]
});
