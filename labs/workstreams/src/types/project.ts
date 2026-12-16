/**
 * Project: done when every child is done and the owner confirms the objective is met.
 */
import { defineWorkstreamType } from "../define-type";

export type ProjectInput = { objective: string; issues: { problem: string; branch: string }[] };

const childrenDone = ({ children }: { children: readonly { done: boolean }[] }) => {
  const done = children.filter((c) => c.done).length;
  return { pass: children.length > 0 && done === children.length, why: `${done}/${children.length} children done` };
};

export const project = defineWorkstreamType<ProjectInput>({
  type: "project",
  phases: [
    { name: "objective-set", gate: { owner: "objective-agreed" } },
    {
      name: "planned",
      gate: { check: ({ children }) => ({ pass: children.length > 0, why: `${children.length} children filed` }) },
      work: ({ input }) => input.issues.map((i) => ({ goal: `Fix: ${i.problem}`, child: { type: "issue", title: i.problem, input: i } }))
    },
    { name: "running", gate: { check: childrenDone } },
    { name: "objective-met", gate: { owner: "objective-met" } }
  ],
  done: [{ check: childrenDone }, { owner: "objective-met" }],
  back: []
});
