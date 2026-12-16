/**
 * Issue: triaged, understood, fixing (a Pull request child filed), fixed (every child done),
 * verified. The judge gates stand in for an agent's call: each must give its evidence.
 */
import { defineWorkstreamType } from "../define-type";

export type IssueInput = { problem: string; branch: string };

const childrenDone = ({ children }: { children: readonly { done: boolean }[] }) => {
  const done = children.filter((c) => c.done).length;
  return { pass: children.length > 0 && done === children.length, why: `${done}/${children.length} children done` };
};

export const issue = defineWorkstreamType<IssueInput>({
  type: "issue",
  phases: [
    { name: "triaged", gate: { judge: ({ input }) => ({ pass: input.problem.length > 0, why: `clear problem: ${input.problem}` }) } },
    { name: "understood", gate: { judge: ({ input }) => ({ pass: true, why: `repro written for: ${input.problem}` }) } },
    {
      name: "fixing",
      gate: { check: ({ children }) => ({ pass: children.length > 0, why: `${children.length} PRs filed` }) },
      todo: ({ input }) => [{ goal: `Land a PR for: ${input.problem}`, child: { type: "pull-request", title: `PR: ${input.problem}`, input: { branch: input.branch } } }]
    },
    { name: "fixed", gate: { check: childrenDone } },
    { name: "verified", gate: { judge: (ctx) => (childrenDone(ctx).pass ? { pass: true, why: "linked PRs merged, problem gone" } : { pass: false, why: "no merged fix yet" }) } }
  ],
  done: [{ check: childrenDone }],
  back: []
});
