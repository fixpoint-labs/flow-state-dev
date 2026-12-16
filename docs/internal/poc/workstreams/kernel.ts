/**
 * The shared substrate every workstream POC runs on: a small, in-memory model of the pieces
 * FSD already has, named after them so each option's additions stand out.
 *
 * - `Board`: a session's task collection. Statuses and allowed transitions are copied from
 *   `packages/orchestration/src/tasks/schema/task-status.ts`; `deps` gate claiming as the
 *   real board does. Two hooks (`claimFilter`, `completeGuard`) are NOT in the real board:
 *   options that need them say so, and the analysis counts them as framework changes.
 * - `Sessions`: private to one owner (the engine rule). State and board read only by the owner.
 * - `Resources`: `workstreams/<project>/~<owner>/<id>` entries, writable by the owner and
 *   readable by the project's members (FIX-1793's rule).
 * - `FakeGitHub`: just enough of a PR to drive every gate on the page's Pull request type.
 * - `Agent`: performs a task's action against FakeGitHub, standing in for a model run.
 *
 * Nothing here is an option. Options import it and add only what their design needs.
 */

export type UserId = string;

export class Log {
  lines: string[] = [];
  add(line: string): void {
    this.lines.push(line);
  }
}

// ---------------------------------------------------------------- tasks / boards

export type TaskStatus = "pending" | "in_progress" | "held" | "completed" | "errored" | "cancelled";

/** Copied from task-status.ts: completed is terminal; in_progress cannot go to held. */
const ALLOWED: Record<TaskStatus, TaskStatus[]> = {
  pending: ["in_progress", "held", "cancelled"],
  in_progress: ["completed", "errored", "pending", "cancelled"],
  held: ["pending", "cancelled"],
  completed: [],
  errored: [],
  cancelled: []
};

export type TaskAction =
  | { kind: "push-and-open-pr"; branch: string }
  | { kind: "mark-ready"; reviewers: string[] }
  | { kind: "resolve-thread"; thread: number }
  | { kind: "fix-ci" }
  | { kind: "rerun-flaky-e2e" }
  | { kind: "run-child"; childSessionId?: string; childRef?: string }
  | { kind: "note"; text: string };

export interface Task {
  id: string;
  goal: string;
  status: TaskStatus;
  deps?: string[];
  /** The run that works it (real field `run.sessionId`); for a linked child, the child's session. */
  run?: { sessionId: string };
  action?: TaskAction;
  /** Free fields an option adds to the row (C adds type/phase/gates, D adds phase). */
  [extra: string]: unknown;
}

let nextId = 0;
export const newId = (prefix: string) => `${prefix}-${++nextId}`;

export class Board {
  tasks = new Map<string, Task>();
  /** NOT in the real board. D uses it to keep tasks of an inactive phase from being claimed. */
  claimFilter: (task: Task) => boolean = () => true;
  /** NOT in the real board. C uses it to refuse `completed` until a typed task's done check passes. */
  completeGuard: (task: Task) => string | null = () => null;

  readonly sessionId: string;
  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  file(fields: Omit<Task, "id" | "status"> & { status?: TaskStatus }): Task {
    const task: Task = { status: "pending", ...fields, id: newId("task") };
    this.tasks.set(task.id, task);
    return task;
  }

  /** Move a task, enforcing the real transition table. Returns a refusal string or null. */
  move(id: string, to: TaskStatus): string | null {
    const task = this.tasks.get(id);
    if (!task) return `no task ${id}`;
    if (!ALLOWED[task.status].includes(to)) return `transition ${task.status} -> ${to} not allowed`;
    if (to === "completed") {
      const refusal = this.completeGuard(task);
      if (refusal) return refusal;
    }
    task.status = to;
    return null;
  }

  claimable(): Task[] {
    return [...this.tasks.values()].filter(
      (t) =>
        t.status === "pending" &&
        (t.deps ?? []).every((d) => this.tasks.get(d)?.status === "completed") &&
        this.claimFilter(t)
    );
  }

  list(): Task[] {
    return [...this.tasks.values()];
  }
}

// ---------------------------------------------------------------- sessions

export interface Session {
  id: string;
  owner: UserId;
  worker: string;
  state: Record<string, unknown>;
  board: Board;
}

export class Sessions {
  all = new Map<string, Session>();
  create(owner: UserId, worker: string): Session {
    const id = newId("session");
    const session: Session = { id, owner, worker, state: {}, board: new Board(id) };
    this.all.set(id, session);
    return session;
  }
  /** Engine rule: a session is private to its owner. */
  read(id: string, reader: UserId): Session | { denied: string } {
    const s = this.all.get(id);
    if (!s) return { denied: "no such session" };
    if (s.owner !== reader) return { denied: `session ${id} is private to ${s.owner}` };
    return s;
  }
}

// ---------------------------------------------------------------- shared resources (FIX-1793 rule)

export class Resources {
  values = new Map<string, unknown>();
  writes = 0;
  readonly members: Map<string, Set<UserId>>;
  constructor(members: Map<string, Set<UserId>>) {
    this.members = members;
  }

  key(project: string, owner: UserId, id: string): string {
    return `workstreams/${project}/~${owner}/${id}`;
  }
  private place(key: string) {
    const [, project, owner] = key.split("/");
    return { project: project!, owner: owner!.slice(1) };
  }
  write(key: string, writer: UserId, value: unknown): string | null {
    const { owner } = this.place(key);
    if (writer !== owner) return `only ${owner} writes ${key}`;
    this.values.set(key, structuredClone(value));
    this.writes++;
    return null;
  }
  read<T>(key: string, reader: UserId): T | { denied: string } {
    const { project } = this.place(key);
    if (!this.members.get(project)?.has(reader)) return { denied: `${reader} is not in ${project}` };
    const v = this.values.get(key);
    return v === undefined ? { denied: "no such entry" } : (structuredClone(v) as T);
  }
}

// ---------------------------------------------------------------- fake GitHub

export type ChecksState = "pending" | "green" | "red";
export interface FakePr {
  number: number;
  branch: string;
  open: boolean;
  draft: boolean;
  reviewers: string[];
  reviewed: boolean;
  threads: Map<number, { resolved: boolean }>;
  checks: ChecksState;
  merged: boolean;
}
export type GhEvent =
  | { kind: "new-review-comment"; pr: number; thread: number }
  | { kind: "checks-failed"; pr: number }
  | { kind: "checks-passed"; pr: number }
  | { kind: "merged"; pr: number };

export class FakeGitHub {
  branches = new Set<string>();
  prs = new Map<number, FakePr>();
  queue: GhEvent[] = [];
  private nextPr = 6500;
  private nextThread = 1;

  push(branch: string): void {
    this.branches.add(branch);
  }
  openPr(branch: string): number {
    const number = ++this.nextPr;
    this.prs.set(number, {
      number,
      branch,
      open: true,
      draft: true,
      reviewers: [],
      reviewed: false,
      threads: new Map(),
      checks: "pending",
      merged: false
    });
    return number;
  }
  prFor(branch: string): FakePr | undefined {
    return [...this.prs.values()].find((p) => p.branch === branch);
  }
  markReady(n: number, reviewers: string[]): void {
    const pr = this.prs.get(n)!;
    pr.draft = false;
    pr.reviewers = reviewers;
  }
  review(n: number, threads: number): number[] {
    const pr = this.prs.get(n)!;
    pr.reviewed = true;
    const ids: number[] = [];
    for (let i = 0; i < threads; i++) {
      const id = this.nextThread++;
      pr.threads.set(id, { resolved: false });
      ids.push(id);
      this.queue.push({ kind: "new-review-comment", pr: n, thread: id });
    }
    return ids;
  }
  resolve(n: number, thread: number): void {
    this.prs.get(n)!.threads.get(thread)!.resolved = true;
  }
  setChecks(n: number, state: ChecksState): void {
    this.prs.get(n)!.checks = state;
    if (state === "red") this.queue.push({ kind: "checks-failed", pr: n });
    if (state === "green") this.queue.push({ kind: "checks-passed", pr: n });
  }
  merge(n: number): void {
    const pr = this.prs.get(n)!;
    pr.merged = true;
    pr.open = false;
    this.queue.push({ kind: "merged", pr: n });
  }
  drain(): GhEvent[] {
    const events = this.queue;
    this.queue = [];
    return events;
  }
}

// ---------------------------------------------------------------- the agent (stands in for a model run)

/** Performs one task's action. The PR's number is found by branch, as a real agent would. */
export function performAction(gh: FakeGitHub, action: TaskAction | undefined, branch: string): string {
  if (!action) return "nothing to do";
  const pr = gh.prFor(branch);
  switch (action.kind) {
    case "push-and-open-pr":
      gh.push(action.branch);
      return `pushed ${action.branch}, opened draft #${gh.openPr(action.branch)}`;
    case "mark-ready":
      gh.markReady(pr!.number, action.reviewers);
      return `marked #${pr!.number} ready, asked ${action.reviewers.join(", ")}`;
    case "resolve-thread":
      gh.resolve(pr!.number, action.thread);
      return `answered and resolved thread ${action.thread}`;
    case "fix-ci":
      gh.setChecks(pr!.number, "pending");
      return `pushed a CI fix to #${pr!.number}`;
    case "rerun-flaky-e2e":
      return `re-ran e2e on #${pr!.number}`;
    case "note":
      return action.text;
    case "run-child":
      return "child runs in its own session";
  }
}

// ---------------------------------------------------------------- the world

export interface World {
  log: Log;
  gh: FakeGitHub;
  sessions: Sessions;
  resources: Resources;
  project: string;
  owner: UserId;
  /** A second member of the shared project, who reads progress but owns none of this work. */
  peer: UserId;
  /** Owner answers to owner gates, keyed by a question id the option chooses. */
  answers: Map<string, boolean>;
}

export function makeWorld(): World {
  const members = new Map([["sidebar", new Set(["jake", "alice"])]]);
  return {
    log: new Log(),
    gh: new FakeGitHub(),
    sessions: new Sessions(),
    resources: new Resources(members),
    project: "sidebar",
    owner: "jake",
    peer: "alice",
    answers: new Map()
  };
}
