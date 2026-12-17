/**
 * The Pull Request workstream, reactive: nothing opens it up front. A PR gets opened, by our own
 * flow or by the harness on its own, and the `pull-request-opened` event opens one workstream for
 * that PR (keyed by its number), linked to the coding task that owns the branch. From there it
 * watches: runs the reviewers, sends what's actionable (threads, a red CI) back to that coding task,
 * re-reviews once it's addressed, and is done at the merge.
 *
 * Every act and judge is a block. These are handlers; any of them could be a sequencer, a
 * generator or a hook.
 */
import { handler } from "@flow-state-dev/core";
import type { FakeCodingTasks, FakeReviewers } from "../coding";
import type { FakeGitHub } from "../github";
import { actOutputSchema, defineWorkstream, judgementSchema, phaseInputSchema, type PhaseInput } from "./define";

type Pr = { pr: number; branch: string; codingTask: string };
const pr = (input: PhaseInput) => input.input as Pr;

export function pullRequestWorkstream(services: { github: FakeGitHub; reviewers: FakeReviewers; coding: FakeCodingTasks }) {
  const { github, reviewers, coding } = services;
  const act = (name: string, run: (input: PhaseInput) => string) =>
    handler({ name, inputSchema: phaseInputSchema, outputSchema: actOutputSchema, execute: (input) => run(input) });
  const judge = (name: string, run: (input: PhaseInput) => { verdict: string; reason: string }) =>
    handler({ name, inputSchema: phaseInputSchema, outputSchema: judgementSchema, execute: (input) => run(input) });

  return defineWorkstream({
    name: "pull-request",
    opensOn: {
      event: "pull-request-opened",
      key: (p) => `pr-${p.number}`,
      open: (p) => {
        const codingTask = coding.taskFor(String(p.branch));
        if (!codingTask) throw new Error(`no coding task owns ${String(p.branch)}`);
        return { title: `PR #${String(p.number)}`, input: { pr: p.number, branch: p.branch, codingTask } };
      }
    },
    phases: {
      review: {
        act: act("pr-run-reviewers", (input) => `reviewers left ${reviewers.run(pr(input).branch)} threads`),
        judge: judge("pr-judge-review", (input) => {
          if (!github.findPr(pr(input).branch)?.reviewed) return { verdict: "wait", reason: "reviews not in" };
          const open = github.openThreads(pr(input).branch).length;
          return open > 0 ? { verdict: "changes", reason: `${open} open threads` } : { verdict: "approve", reason: "no open threads" };
        }),
        verdicts: { changes: "next", approve: { to: "ci" } }
      },
      address: {
        act: act("pr-send-to-coding-task", (input) => {
          const { pr: number, branch, codingTask } = pr(input);
          const text = input.reason.startsWith("checks red") ? "CI is red, fix it" : `address ${github.openThreads(branch).length} review threads`;
          coding.send(codingTask, number, text);
          return `sent ${codingTask}: ${text}`;
        }),
        judge: judge("pr-judge-addressed", (input) =>
          coding.pending(pr(input).codingTask, pr(input).pr) > 0
            ? { verdict: "wait", reason: `${pr(input).codingTask} is on it` }
            : { verdict: "addressed", reason: "the coding task pushed a fix" }
        ),
        verdicts: { addressed: { to: "review", maxRounds: 3 } }
      },
      ci: {
        judge: judge("pr-judge-checks", (input) => {
          const c = github.checks(pr(input).branch);
          return c === "pending" ? { verdict: "wait", reason: "checks pending" } : { verdict: c, reason: `checks ${c}` };
        }),
        verdicts: { green: "next", red: { to: "address", maxRounds: 3 } }
      },
      merged: {
        judge: judge("pr-judge-merged", (input) =>
          github.findPr(pr(input).branch)?.merged ? { verdict: "merged", reason: "merged" } : { verdict: "wait", reason: "not merged" }
        ),
        verdicts: { merged: "done" }
      }
    },
    // A person comments after the reviewers were happy: straight to the coding task.
    on: { "review-comment": { to: "address", maxRounds: 3 } }
  });
}
