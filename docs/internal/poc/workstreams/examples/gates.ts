// fallow-ignore-file unresolved-import
/**
 * Gate checks shared by every example: plain async functions over GitHub. Every option calls the
 * same ones; what differs is who calls them and where the result is kept.
 */
import type { GitHub } from "./github"; // stands in for the app's GitHub client

export type GateResult = { pass: true; why: string } | { pass: false; why: string } | { ask: string };
export type Gate<TInput> = (input: TInput, ctx: { github: GitHub }) => Promise<GateResult>;

export interface PrInput {
  repo: string;
  branch: string;
}

export const remoteBranchAndPr: Gate<PrInput> = async ({ repo, branch }, { github }) => {
  const pr = await github.findPr(repo, branch);
  return pr ? { pass: true, why: `#${pr.number} open` } : { pass: false, why: "no PR yet" };
};

export const readyAndReviewed: Gate<PrInput> = async ({ repo, branch }, { github }) => {
  const pr = await github.findPr(repo, branch);
  return pr && !pr.draft && pr.reviews > 0 ? { pass: true, why: "reviewed" } : { pass: false, why: "waiting for review" };
};

export const threadsResolved: Gate<PrInput> = async ({ repo, branch }, { github }) => {
  const open = await github.openThreads(repo, branch);
  return open === 0 ? { pass: true, why: "all threads resolved" } : { pass: false, why: `${open} open threads` };
};

export const requiredChecksGreen: Gate<PrInput> = async ({ repo, branch }, { github }) => {
  const state = await github.checks(repo, branch);
  return state === "green" ? { pass: true, why: "checks green" } : { pass: false, why: `checks ${state}` };
};

export const prMerged: Gate<PrInput> = async ({ repo, branch }, { github }) => {
  const pr = await github.findPr(repo, branch);
  return pr?.merged ? { pass: true, why: "merged" } : { pass: false, why: "not merged" };
};
