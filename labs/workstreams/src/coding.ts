/**
 * Fakes for the reactive Pull Request workstream: coding tasks (each a harness run on a branch,
 * with an inbox the PR watcher sends work to) and reviewers (agents that leave review threads).
 * A real app has the task board and its review workers here.
 */
import type { FakeGitHub } from "./github";

export class FakeCodingTasks {
  private tasks = new Map<string, { branches: string[]; inbox: { pr: number; text: string; handled: boolean }[] }>();

  start(id: string, branch: string): void {
    this.tasks.set(id, { branches: [branch], inbox: [] });
  }
  /** The harness pushed another branch (it may open a second PR on its own). */
  pushedBranch(id: string, branch: string): void {
    this.tasks.get(id)!.branches.push(branch);
  }
  taskFor(branch: string): string | undefined {
    return [...this.tasks.entries()].find(([, t]) => t.branches.includes(branch))?.[0];
  }
  send(id: string, pr: number, text: string): void {
    this.tasks.get(id)!.inbox.push({ pr, text, handled: false });
  }
  pending(id: string, pr: number): number {
    return this.tasks.get(id)!.inbox.filter((m) => m.pr === pr && !m.handled).length;
  }
  inbox(id: string): string[] {
    return this.tasks.get(id)!.inbox.map((m) => `#${m.pr}: ${m.text}`);
  }

  // The test drives the harness: it handles its inbox for one branch, answering threads and pushing.
  respond(id: string, branch: string, github: FakeGitHub): void {
    for (const t of github.openThreads(branch)) github.resolveThread(branch, t);
    github.pushFix(branch);
    const pr = github.findPr(branch)!.number;
    for (const m of this.tasks.get(id)!.inbox) if (m.pr === pr) m.handled = true;
  }
}

/** Review agents. Each run leaves the next scripted number of threads on the PR. */
export class FakeReviewers {
  runs = 0;
  constructor(
    private github: FakeGitHub,
    private script: number[]
  ) {}
  run(branch: string): number {
    this.runs += 1;
    const comments = this.script.shift() ?? 0;
    this.github.review(branch, comments);
    return comments;
  }
}
