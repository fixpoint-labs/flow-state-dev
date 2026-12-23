/** The `night-shift` plugin in the real Teammates host: what is packed, what its record takes, and who may write it. Its screens: `example-night-shift-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { type Client, viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply as applyWith, caughtUp, CHECK_MS, type Edit, goOn, HAND_OVER_MS, type Heard, inOrder, isLeft, type Job, type JobList, labelOf, LONGEST, type Live, MOST_JOBS, NO_JOBS, quoteFrom, readInPart, see, tally, wordsOf } from "../../../plugins/night-shift/ui/rules";
import { asCsv, asMarkdown } from "../../../plugins/night-shift/ui/export";
import { closePlugins, openPlugin, packExample, scriptedModel } from "./example-plugin-host";

const SLUG = "night-shift";
const CHECKER = "teammates.job-checker";
const T = 1_000_000;
const newJob = (id: string, text = `Job ${id}`) => ({ id, text, to: "teammates.writer", toName: "Writer", codeWith: null });
/** The key of a job's hand-over `turn`, as the server would have made it. */
const keyOf = (id: string, turn: number) => `key-${id}-${turn}`;
const apply = (list: JobList, edit: Edit | Heard) => {
  const id = edit.do === "add" ? edit.job.id : "id" in edit ? edit.id : "";
  return applyWith(list, edit, keyOf(id, (list.jobs.find((job) => job.id === id)?.turn ?? -1) + 2));
};
const play = (list: JobList, ...edits: (Edit | Heard)[]) => edits.reduce((now, edit) => apply(now, edit), list);
const add = (id: string, text?: string): Edit => ({ do: "add", job: newJob(id, text), at: T });
const start: Edit = { do: "start", at: T };
const filed = (id: string, turn = 1): Edit => ({ do: "filed", id, turn, taskId: `task-${id}-${turn}` });
const ended = (id: string, how: "completed" | "errored" | "cancelled" = "completed", said = "The answer.", turn = 1): Heard => ({ do: "ended", id, key: keyOf(id, turn), taskId: `task-${id}-${turn}`, ending: { how, said, at: T + 60_000 } });
const sign = (id: string, as: "done" | "blocked" | "needs", line = "One line.", turn = 1, quote = "The answer."): Heard => ({ do: "sign", taskId: `task-${id}-${turn}`, as, line, quote });
const settle = (id: string, done = true, turn = 1): Edit => ({ do: "settle", id, turn, done });
const jobOf = (list: JobList, id: string): Job => list.jobs.find((one) => one.id === id)!;
const running: Live = { id: "task-a-1", labels: [], status: "running", startedAt: T, completedAt: null, waits: [] };
const at = (list: JobList, id: string, live?: Live, now = T + 61_000) => see(list, jobOf(list, id), live, now);

afterEach(closePlugins);

describe("the rules of the job list", () => {
  it("starts once, so two windows never hand the same jobs over", () => {
    const list = play(NO_JOBS, add("a"), start);
    expect(() => apply(list, start)).toThrow("already started");
    expect(() => apply(list, { do: "hand", id: "a", turn: 0, at: T + 1_000 })).toThrow("just being handed over");
    // The window that took it went away: the job is offered again.
    expect(at(list, "a", undefined, T + HAND_OVER_MS + 1).is).toBe("unsent");
    expect(apply(list, { do: "hand", id: "a", turn: 0, at: T + HAND_OVER_MS + 1 }).jobs).toHaveLength(1);
  });

  it("refuses what a list can't hold, in words", () => {
    expect(() => apply(NO_JOBS, start)).toThrow("There are no jobs to start.");
    expect(() => apply(NO_JOBS, add("a", "  "))).toThrow("Say what should be done.");
    expect(() => apply(NO_JOBS, add("a", "x".repeat(LONGEST.text + 1)))).toThrow("too long");
    expect(() => play(NO_JOBS, add("a", "Same  thing"), add("b", "same thing"))).toThrow("Writer already has that job.");
    const full = play(NO_JOBS, ...Array.from({ length: MOST_JOBS }, (_, i) => add(`j${i}`)));
    expect(() => apply(full, add("more"))).toThrow(`holds ${MOST_JOBS} jobs`);
  });

  it("keeps an ending that was heard before the hand-over came through, and drops a late one from an earlier turn", () => {
    const quick = play(NO_JOBS, add("a"), start, ended("a"), filed("a"));
    expect(jobOf(quick, "a").ending?.said).toBe("The answer.");
    const again = play(quick, sign("a", "blocked"), { do: "hand", id: "a", turn: 1, at: T }, filed("a", 2));
    expect(jobOf(again, "a")).toMatchObject({ turn: 2, ending: null, signed: null });
    expect(apply(again, ended("a"))).toBe(again);
  });

  it("never pairs the ending of one task with another", () => {
    const list = play(NO_JOBS, add("a"), start, ended("a"));
    expect(apply(list, { do: "filed", id: "a", turn: 1, taskId: "another" })).toBe(list);
  });

  it("keeps the first of two tasks filed for the same hand-over, and the ending of the other out", () => {
    // A window that stalled for longer than its claim files after another one did. It must see it lost, so it stops its own.
    const list = play(NO_JOBS, add("a"), start, filed("a"));
    expect(apply(list, { do: "filed", id: "a", turn: 1, taskId: "late" })).toBe(list);
    expect(apply(list, { ...ended("a", "cancelled", ""), taskId: "late" } as Heard)).toBe(list);
  });

  it("takes an ending only from the task the screen filed, whatever a teammate writes on its own", () => {
    const forged = (key: string): Heard => ({ ...ended("a", "completed", "Forged."), key, taskId: "forged" }) as Heard;
    const waiting = play(NO_JOBS, add("a"), start);
    expect(apply(waiting, forged("guess"))).toBe(waiting);
    // A key is spent with its hand-over, so one read off a task opens nothing later.
    const over = play(waiting, filed("a"), ended("a"));
    expect(apply(over, forged(keyOf("a", 1)))).toBe(over);
  });

  it("refuses an answer to a question that was answered in another window", () => {
    const moved = play(NO_JOBS, add("a"), start, filed("a"), ended("a"), filed("a", 2), ended("a", "completed", "Again.", 2));
    expect(() => apply(moved, { do: "hand", id: "a", turn: 1, at: T })).toThrow("moved on");
  });

  it("finds a job's task by its label when the save that named it was lost", () => {
    const asked = jobOf(play(NO_JOBS, add("a"), start, filed("a"), ended("a"), sign("a", "needs")), "a");
    const followUp = { ...running, id: "task-a-2", labels: [labelOf(asked)] };
    // The old question must not come back while its answer is being worked on.
    expect(caughtUp(asked, [followUp])).toMatchObject({ turn: 2, taskId: "task-a-2", ending: null, signed: null });
    expect(caughtUp(asked, [{ ...followUp, labels: [labelOf({ ...asked, next: keyOf("a", 1) })] }])).toBe(asked);
  });

  it("follows a job that was tried again in Teammates, and waits for an ending it hasn't heard", () => {
    const failed = play(NO_JOBS, add("a"), start, filed("a"), ended("a", "errored", "No key."));
    expect(at(failed, "a", running).is).toBe("working");
    const open = play(NO_JOBS, add("a"), start, filed("a"));
    // Never "finished without an answer": the answer is only late.
    expect(at(open, "a", { ...running, status: "done", completedAt: T }, T + CHECK_MS * 5).is).toBe("checking");
  });

  it("reads the words of a coding run, never its record", () => {
    expect(wordsOf({ branch: "x", commits: 2, answer: "The tests pass." })).toBe("The tests pass.");
    expect(wordsOf("Plain")).toBe("Plain");
    expect(wordsOf({ branch: "x" })).toBe("");
  });

  it("never lets a failed task be signed off as done", () => {
    const failed = play(NO_JOBS, add("a"), start, filed("a"), ended("a", "errored", "No key."));
    expect(() => apply(failed, sign("a", "done"))).toThrow("isn't done");
    expect(at(failed, "a")).toMatchObject({ is: "blocked", line: "No key." });
  });

  it("says nobody checked an answer when the checker never did", () => {
    const list = play(NO_JOBS, add("a"), start, filed("a"), ended("a", "completed", "## Result\n**It works.**"));
    expect(at(list, "a").is).toBe("checking");
    expect(at(list, "a", undefined, T + 60_000 + CHECK_MS)).toMatchObject({ is: "unchecked", line: "Result" });
    expect(tally([at(list, "a", undefined, T + 60_000 + CHECK_MS)])).toBe("1 finished, not checked");
  });

  it("puts what needs the user first", () => {
    const list = play(NO_JOBS, add("a"), add("b"), add("c"), start, ...["a", "b", "c"].map((id) => filed(id)), ended("a"), sign("a", "done"), ended("b"), sign("b", "blocked"));
    const wait = { id: "q", takes: "words", prompt: "Which one?", since: T, sessionId: "s", run: null } as const;
    const live = (waits: Live["waits"]): Live => ({ ...running, waits });
    const working = list.jobs.map((job) => at(list, job.id, job.id === "c" ? live([]) : undefined));
    expect(tally(working)).toBe("1 done, 1 blocked, 1 under way");
    const rested = list.jobs.map((job) => at(list, job.id, job.id === "c" ? live([wait]) : undefined));
    expect(inOrder(rested).map((one) => one.job.id)).toEqual(["c", "b", "a"]);
    expect(tally(rested)).toBe("1 done, 1 blocked, 1 needs you");
  });

  it("sends a job back in the user's words only", () => {
    const job = jobOf(play(NO_JOBS, add("a", "Write it"), start, filed("a"), ended("a"), sign("a", "blocked", "No key.")), "a");
    expect(goOn({ ...job, signed: { ...job.signed!, as: "needs" } }, " Use mine ")).toMatch(/^Write it\n[^]*left open: Use mine\n/);
    // Not an answer: nobody had put a question.
    expect(goOn({ ...job, signed: { ...job.signed!, as: "done" } }, "Shorter")).toMatch(/^Write it\n[^]*sent it back: Shorter\n/);
    // The checker's line comes from what a teammate read, so it never becomes an instruction.
    expect(goOn(job, undefined)).not.toContain("No key.");
    expect(goOn(job, undefined)).toMatch(/^Write it\n/);
  });
});

describe("a checked result", () => {
  const over = (said: string, how: "completed" | "errored" = "completed") => play(NO_JOBS, add("a"), start, filed("a"), ended("a", how, said));

  it("quotes only words that are in the answer, as the answer has them", () => {
    const said = "## Result\n**Option B** costs\nhalf as much. It\u2019s as fast \u2014 in every region.";
    expect(quoteFrom(said, "option B costs half as much")).toBeUndefined();
    expect(quoteFrom(said, "Option B costs half as much.")).toBe("Option B costs half as much.");
    // A model retypes quotation marks and dashes. The list shows the answer's own.
    expect(quoteFrom(said, "It's as fast - in every region.")).toBe("It\u2019s as fast \u2014 in every region.");
    expect(quoteFrom(said, "Option B costs a third as much.")).toBeUndefined();
    // A word would be found anywhere, and shows nothing.
    expect(quoteFrom(said, "half")).toBeUndefined();
    expect(quoteFrom("Yes.", "Yes.")).toBe("Yes.");
    // Marks that are part of the words are never dropped, and where a passage starts makes no difference.
    expect(quoteFrom('Set `user__name` to "disabled" before restarting.', 'username to "disabled"')).toBeUndefined();
    expect(quoteFrom("Call `__init__` before anything else.", "Call init before anything")).toBeUndefined();
    expect(quoteFrom("Call `__init__` before anything else.", "Call __init__ before anything")).toBe("Call __init__ before anything");
    expect(quoteFrom("The final expression is alpha - beta gamma delta.", "- beta gamma delta.")).toBe("- beta gamma delta.");
  });

  it("refuses a reading whose quote isn't in the answer, and takes one of a run that broke", () => {
    expect(() => apply(over("About a dozen invoices."), sign("a", "done", "14 invoices.", 1, "Exactly 14 invoices."))).toThrow("aren't in the answer");
    expect(jobOf(apply(over("No key.", "errored"), sign("a", "blocked", "It has no key.", 1, "")), "a").signed).toMatchObject({ quote: null });
  });

  it("lets the user overrule the checker, and never the other way round", () => {
    const blocked = play(over("The answer."), sign("a", "blocked", "It isn't there."));
    const settled = apply(blocked, settle("a"));
    expect(at(settled, "a")).toMatchObject({ is: "done", line: "It isn't there." });
    // A late reading changes what the checker says, not what the user said.
    expect(at(apply(settled, sign("a", "blocked", "Still not there.")), "a").is).toBe("done");
    expect(at(apply(settled, settle("a", false)), "a").is).toBe("blocked");
    // Sent back: the new answer is judged afresh.
    expect(jobOf(play(settled, { do: "hand", id: "a", turn: 1, at: T }, filed("a", 2)), "a").settled).toBe(false);
    expect(() => apply(play(NO_JOBS, add("a"), start, filed("a")), settle("a"))).toThrow("hasn't finished");
  });

  it("clears what is done and nothing else, and collects jobs again once it is empty", () => {
    const list = play(NO_JOBS, add("a"), add("b"), add("c"), start, ...["a", "b", "c"].map((id) => filed(id)), ended("a"), sign("a", "done"), ended("b"), sign("b", "blocked"));
    const cleared = apply(list, { do: "clear", ids: ["a", "b"] });
    expect([cleared.jobs.map((job) => job.id), cleared.startedAt]).toEqual([["b", "c"], T]);
    // One that got done while the user was asked about the others stays.
    expect(apply(list, { do: "clear", ids: ["c"] })).toBe(list);
    expect(apply(cleared, { do: "clear", ids: ["a", "b"] })).toBe(cleared);
    expect(play(over("The answer."), sign("a", "done"), { do: "clear", ids: ["a"] })).toMatchObject({ jobs: [], startedAt: null });
  });

  it("keeps a long answer whole, and says so when even that is cut", () => {
    const long = "word ".repeat(9_000) + "END OF CHAPTER";
    const job = jobOf(play(over(long), sign("a", "done", "A chapter.", 1, "END OF CHAPTER")), "a");
    expect([job.ending!.said, readInPart(job)]).toEqual([long, true]);
    // A spreadsheet cell holds less than the list does.
    expect(asCsv([at(play(over(long), sign("a", "done", "A chapter.", 1, "END OF CHAPTER")), "a")])).toMatch(/start of the answer only[^]*\[Cut here: a spreadsheet cell/);
    expect(readInPart(jobOf(play(over("The answer."), sign("a", "done")), "a"))).toBe(false);
    expect(jobOf(over("x".repeat(LONGEST.said + 1)), "a").ending!.said).toMatch(/x\n\n\[Cut here/);
  });

  it("says a job was called off, whatever the checker makes of it", () => {
    const off = { ...running, status: "cancelled", completedAt: T + 1 };
    expect(at(play(NO_JOBS, add("a"), start, filed("a")), "a", off)).toMatchObject({ is: "blocked", line: "Called off before it finished" });
    expect(at(play(NO_JOBS, add("a"), start, filed("a"), ended("a", "cancelled", ""), sign("a", "needs", "Go on?")), "a")).toMatchObject({ is: "blocked", line: "Called off before it finished" });
  });

  it("brings the earlier answer back when a job that was sent back is called off", () => {
    const done = play(over("The answer."), sign("a", "done"));
    const redo = play(done, { do: "hand", id: "a", turn: 1, at: T }, filed("a", 2));
    expect(at(redo, "a").is).not.toBe("done");
    expect(at(apply(redo, ended("a", "cancelled", "", 2)), "a")).toMatchObject({ is: "done", job: { taskId: "task-a-1", before: null } });
    // Also when the save that named the new task was lost.
    expect(at(play(done, { do: "hand", id: "a", turn: 1, at: T }, ended("a", "cancelled", "", 2)), "a").is).toBe("done");
    // A turn that came to an end of its own counts, whatever it was.
    expect(at(apply(redo, ended("a", "errored", "No key.", 2)), "a")).toMatchObject({ is: "blocked", job: { before: null } });
  });

  it("knows a job that was started and never reached its teammate", () => {
    const list = play(NO_JOBS, add("a"), start);
    expect(isLeft(play(NO_JOBS, add("a")), jobOf(list, "a"), T)).toBe(false);
    expect([T + 1_000, T + HAND_OVER_MS + 1].map((now) => isLeft(list, jobOf(list, "a"), now))).toEqual([false, true]);
    expect(isLeft(apply(list, filed("a")), jobOf(apply(list, filed("a")), "a"), T + HAND_OVER_MS + 1)).toBe(false);
  });

  it("exports every job, and an answer can neither break the file nor run in a spreadsheet", () => {
    const seen = [at(play(over('=HYPERLINK("http://x")\n# Heading, "quoted"'), sign("a", "done", "=1+1", 1, "# Heading, \"quoted\"")), "a")];
    expect(asCsv(seen).split("\r\n")[1]).toBe(`"Job a","Writer","Done","Job Checker","'=1+1","Heading, ""quoted""","'=HYPERLINK(""http://x"")\n# Heading, ""quoted""","${new Date(T + 60_000).toISOString()}"`);
    expect(asMarkdown(seen)).toContain("- Status: Done (checked by Job Checker)");
    expect(asMarkdown(seen)).toContain('\n> # Heading, "quoted"');
    expect(asMarkdown([{ ...seen[0]!, job: { ...seen[0]!.job, settled: true } }])).toContain("(marked by you)");
  });
});

describe("night-shift plugin", () => {
  const edit = async (client: Client, one: Record<string, unknown>, action = "edit") => (await client.flow(SLUG).send(action, { edit: one }, { sessionId: "night-shift-test" })).result({ pollMs: 50 });
  const shown = async (client: Client) => (await client.view(viewRef(SLUG, "show"), {} as never)).value as JobList;

  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  }, 30_000);

  it("opens as a page with a tab that counts what waits, and as nothing else", async () => {
    const app = await openPlugin(SLUG);
    const ours = async (slot: string) => (await app.fills(slot)).filter((fill) => fill.key.includes(SLUG)).map(({ key, title, fields, error }) => ({ key, title, fields, error }));
    expect(await ours("pages")).toEqual([{ key: SLUG, title: "Job List", fields: { icon: "clock", waiting: "night-shift/waiting" }, error: undefined }]);
    // Its line in the sidebar has nothing to open: it draws itself while a job waits, and is empty otherwise.
    expect((await ours("sectionItems")).map(({ key, fields, error }) => [key, fields ?? {}, error])).toEqual([["workers/night-shift", {}, undefined]]);
    expect(await ours("sheets")).toEqual([]);
  }, 30_000);

  it("keeps a list per user and over a restart, and takes no ending from a screen", async () => {
    let app = await openPlugin(SLUG);
    await edit(app.client(), { do: "add", job: newJob("a") });
    await edit(app.client(), { do: "start" });
    // The server says when, whatever the screen sends.
    expect(Math.abs((await shown(app.client())).startedAt! - Date.now())).toBeLessThan(60_000);
    expect((await edit(app.client(), { do: "sign", taskId: "x", as: "done", line: "Done", quote: "Done" })).status).not.toBe("completed");
    expect((await shown(app.client("bob"))).jobs).toEqual([]);
    app = await app.restart();
    expect((await shown(app.client())).jobs.map((job) => job.text)).toEqual(["Job a"]);
  }, 30_000);

  it("ignores a task marked as a job's by anyone without the server's key", async () => {
    const app = await openPlugin(SLUG, { model: scriptedModel([]).resolver });
    const client = app.client();
    await edit(client, { do: "add", job: newJob("a") });
    await edit(client, { do: "start" });
    const checker = await createWorkforceClient(client).ensureWorkerSession({ worker: CHECKER });
    const flow = client.flow(checker.flowId ?? checker.flowKind);
    const file = async (key: string) => {
      const sent = await flow.send("createTask_tasks", { goal: "Say something", assignee: "teammates.writer", metadata: { nightShift: { job: "a", key } } }, { sessionId: checker.id });
      const { taskId } = (await sent.result({ pollMs: 50 })).output as { taskId: string };
      const status = async () => ((await client.view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { id: string; status: string }[] }).tasks.find((task) => task.id === taskId)?.status;
      await expect.poll(status, { timeout: 15_000 }).toBe("done");
      return taskId;
    };
    await file("guess");
    expect((await shown(client)).jobs[0]).toMatchObject({ taskId: null, ending: null });
    const real = await file((await shown(client)).jobs[0]!.next);
    await expect.poll(async () => (await shown(client)).jobs[0], { timeout: 15_000 }).toMatchObject({ taskId: real, turn: 1, ending: { how: "completed" } });
  }, 60_000);

  it("gives the checker's tools to nobody else, and the checker only the teammates it names", async () => {
    const { resolver, calls } = scriptedModel([]);
    const app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    for (const worker of [CHECKER, "teammates.writer", "teammates.chief-of-staff"]) {
      const session = await workforce.ensureWorkerSession({ worker });
      const { requestId } = await workforce.send(session.id, "Hello");
      await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
      expect([worker, calls.at(-1)!.tools.some((tool) => /readJobList|signOffJob/.test(tool))]).toEqual([worker, worker === CHECKER]);
      if (worker !== CHECKER) continue;
      // The checker leading everyone would make it the teammate other features take for the team's lead.
      const { delegates } = (await app.client().view(viewRef(session.flowId ?? session.flowKind, "delegates"), {} as never, { sessionId: session.id })).value as { delegates: { worker: string }[] };
      expect(delegates.map((one) => one.worker).sort()).toEqual(["teammates.researcher", "teammates.writer"]);
    }
  }, 30_000);
});
