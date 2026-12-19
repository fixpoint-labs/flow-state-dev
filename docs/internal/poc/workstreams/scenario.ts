/**
 * The one scenario every option runs, and the checks it is judged by.
 *
 * Jake opens a Project in a shared project ("sidebar", members jake and alice). The Project files
 * an Issue, the Issue files a Pull request: three levels, each a task on its parent's board linked
 * to the child. The PR goes through every phase, with two back-moves (CI fails while in CI; a new
 * review comment lands while in CI, with a slow e2e rerun still running). An agent tries to declare
 * the PR and the Project done early. Alice, who owns none of it, reads progress twice.
 */
import type { Board, Task, UserId, World } from "./kernel.ts";
import { finishSlow } from "./runtime.ts";

export type Handle = { id: string; type: string };
export interface View {
  type: string;
  phase: string;
  done: boolean;
}

export interface OptionPoc {
  letter: string;
  name: string;
  world: World;
  openProject(title: string, objective: string): Handle;
  /** Wake whatever drives the workstreams until nothing moves. */
  pump(): void;
  find(type: string): Handle | undefined;
  view(h: Handle, reader: UserId): View | { denied: string };
  /** Phase history: a name when entered forward, `<-name` when a back-move sent it there, `DONE`. */
  history(h: Handle): string[];
  /** The path an agent working the workstream has to say "done". Returns the refusal, or null if accepted. */
  claimDone(h: Handle): string | null;
  /** The task on the parent's board that links to this workstream. */
  linkTask(h: Handle): Task | undefined;
  boards(): Board[];
  /** What happened to the running e2e rerun when the PR went back to feedback. */
  inFlight(): string;
  shape(): { newNouns: string[]; frameworkChanges: string[]; perTypeCode: string; peerReadPath: string; notes: string[] };
}

export interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

const EXPECTED_PR = ["pushed", "in-review", "feedback", "ci", "<-ci", "<-feedback", "ci", "merged", "DONE"];

export function runScenario(poc: OptionPoc): { checks: Check[]; log: string[]; stats: Record<string, unknown> } {
  const w = poc.world;
  const checks: Check[] = [];
  const say = (s: string) => w.log.add(s);
  const fmt = (v: View | { denied: string }) => ("denied" in v ? `DENIED (${v.denied})` : `${v.type} @ ${v.phase}${v.done ? " (done)" : ""}`);

  say(`# ${poc.letter}. ${poc.name}`);
  const project = poc.openProject("Sidebar polish", "The new sidebar ships in 0.x");
  poc.pump();
  say(`> project view: ${fmt(poc.view(project, w.owner))}`);

  say("> Jake agrees the objective");
  w.answers.set(`${project.id}:objective-agreed`, true);
  poc.pump();
  const issue = poc.find("issue");
  const pr = poc.find("pull-request");
  if (!issue || !pr) {
    checks.push({ name: "nests three levels", pass: false, detail: `issue=${!!issue} pr=${!!pr}` });
    return { checks, log: w.log.lines, stats: {} };
  }
  const prNumber = () => w.gh.prFor("fix/sidebar-width")!.number;

  say("> Matt reviews with 2 comments");
  w.gh.review(prNumber(), 2);
  poc.pump();

  say("> CI goes red");
  w.gh.setChecks(prNumber(), "red");
  poc.pump();

  const ownerMid = poc.view(pr, w.owner);
  const peerMid = poc.view(pr, w.peer);
  say(`> mid-way: Jake sees ${fmt(ownerMid)}; Alice sees ${fmt(peerMid)}`);

  say("> Matt adds a comment while the PR is in CI, with the e2e rerun still running");
  w.gh.review(prNumber(), 1);
  poc.pump();
  say(`> in flight: ${poc.inFlight()}`);
  finishSlow(w, poc.boards());
  poc.pump();

  say("> CI goes green");
  w.gh.setChecks(prNumber(), "green");
  poc.pump();

  const earlyPr = poc.claimDone(pr);
  const earlyProject = poc.claimDone(project);
  say(`> agent says PR is done before merge: ${earlyPr ?? "ACCEPTED"}`);
  say(`> agent says Project is done early: ${earlyProject ?? "ACCEPTED"}`);

  say("> a person merges the PR");
  w.gh.merge(prNumber());
  poc.pump();
  const peerLate = poc.view(project, w.peer);
  const projectBeforeConfirm = poc.view(project, w.owner);
  say(`> before owner confirms: Jake sees ${fmt(projectBeforeConfirm)}; Alice sees ${fmt(peerLate)}`);

  say("> Jake confirms the objective is met");
  w.answers.set(`${project.id}:objective-met`, true);
  poc.pump();

  const final = { project: poc.view(project, w.owner), issue: poc.view(issue, w.owner), pr: poc.view(pr, w.owner) };
  say(`> final: ${fmt(final.project)} | ${fmt(final.issue)} | ${fmt(final.pr)}`);
  const prHistory = poc.history(pr);
  say(`> PR history: ${prHistory.join(" → ")}`);

  const isDone = (v: View | { denied: string }) => !("denied" in v) && v.done;
  checks.push({
    name: "PR walks its phases, with both back-moves",
    pass: JSON.stringify(prHistory) === JSON.stringify(EXPECTED_PR),
    detail: prHistory.join(" → ")
  });
  checks.push({
    name: "Done is checked, not declared",
    pass: earlyPr !== null && earlyProject !== null,
    detail: `PR: ${earlyPr ?? "accepted"}; Project: ${earlyProject ?? "accepted"}`
  });
  checks.push({
    name: "Project waits for the owner after its children finish",
    pass: !("denied" in projectBeforeConfirm) && !projectBeforeConfirm.done && projectBeforeConfirm.phase === "objective-met",
    detail: fmt(projectBeforeConfirm)
  });
  checks.push({
    name: "Nesting rolls up to done",
    pass: isDone(final.project) && isDone(final.issue) && isDone(final.pr),
    detail: `${fmt(final.project)} | ${fmt(final.issue)} | ${fmt(final.pr)}`
  });
  const link = poc.linkTask(pr);
  checks.push({
    name: "Parent's task for the PR closes when the PR is done",
    pass: link?.status === "completed",
    detail: link ? `"${link.goal}" ${link.status}` : "no link task"
  });
  checks.push({
    name: "Alice (project member, not owner) reads the PR's phase",
    pass: !("denied" in peerMid) && !("denied" in ownerMid) && peerMid.phase === ownerMid.phase,
    detail: `Jake: ${fmt(ownerMid)}; Alice: ${fmt(peerMid)}`
  });
  checks.push({
    name: "Alice reads the Project's state late on",
    pass: !("denied" in peerLate) && !("denied" in projectBeforeConfirm) && peerLate.phase === projectBeforeConfirm.phase,
    detail: `Alice: ${fmt(peerLate)}`
  });

  const sessions = [...w.sessions.all.values()];
  const stats = {
    sessions: sessions.length,
    workers: [...new Set(sessions.map((s) => s.worker))],
    resourceWrites: w.resources.writes,
    resources: [...w.resources.values.keys()],
    tasks: poc.boards().reduce((n, b) => n + b.list().length, 0),
    ...poc.shape()
  };
  return { checks, log: w.log.lines, stats };
}
