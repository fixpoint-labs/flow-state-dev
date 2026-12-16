/**
 * The GitHub a type's gates read. `FakeGitHub` is an in-memory one for the lab's test; a real app
 * passes a client over the GitHub API with the same methods.
 */
export interface GitHubView {
  findPr(branch: string): { number: number; draft: boolean; reviewers: string[]; reviewed: boolean; merged: boolean } | undefined;
  openThreads(branch: string): number[];
  checks(branch: string): "pending" | "green" | "red";
}

export interface GitHubActions {
  pushAndOpenPr(branch: string): number;
  markReady(branch: string, reviewers: string[]): void;
  resolveThread(branch: string, thread: number): void;
  pushFix(branch: string): void;
}

export class FakeGitHub implements GitHubView, GitHubActions {
  private prs = new Map<string, { number: number; draft: boolean; reviewers: string[]; reviewed: boolean; merged: boolean; threads: Map<number, boolean>; checks: "pending" | "green" | "red" }>();
  private next = 6500;
  private thread = 1;

  pushAndOpenPr(branch: string): number {
    const number = ++this.next;
    this.prs.set(branch, { number, draft: true, reviewers: [], reviewed: false, merged: false, threads: new Map(), checks: "pending" });
    return number;
  }
  markReady(branch: string, reviewers: string[]): void {
    const pr = this.prs.get(branch)!;
    pr.draft = false;
    pr.reviewers = reviewers;
  }
  resolveThread(branch: string, thread: number): void {
    this.prs.get(branch)!.threads.set(thread, true);
  }
  pushFix(branch: string): void {
    this.prs.get(branch)!.checks = "pending";
  }
  findPr(branch: string) {
    const pr = this.prs.get(branch);
    return pr && { number: pr.number, draft: pr.draft, reviewers: pr.reviewers, reviewed: pr.reviewed, merged: pr.merged };
  }
  openThreads(branch: string): number[] {
    return [...(this.prs.get(branch)?.threads ?? new Map<number, boolean>()).entries()].filter(([, resolved]) => !resolved).map(([id]) => id);
  }
  checks(branch: string) {
    return this.prs.get(branch)?.checks ?? "pending";
  }

  // What the outside world does, for the test to drive.
  review(branch: string, comments: number): void {
    const pr = this.prs.get(branch)!;
    pr.reviewed = true;
    for (let i = 0; i < comments; i++) pr.threads.set(this.thread++, false);
  }
  setChecks(branch: string, state: "pending" | "green" | "red"): void {
    this.prs.get(branch)!.checks = state;
  }
  merge(branch: string): void {
    this.prs.get(branch)!.merged = true;
  }
}
