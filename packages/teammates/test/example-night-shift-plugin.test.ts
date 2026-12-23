/** The `night-shift` plugin in the real Teammates host: what is packed, what its record takes, and who may write it. Its screens: `example-night-shift-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { type Client, viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, caughtUp, CHECK_MS, type Edit, goOn, HAND_OVER_MS, type Heard, inOrder, type Job, labelOf, LONGEST, type Live, MOST_JOBS, type Night, NO_NIGHT, see, skyOf, tally, wordsOf } from "../../../plugins/night-shift/ui/rules";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";
import { nightModel } from "./example-night-shift-model";

const SLUG = "night-shift";
const OWL = "teammates.night-shift-owl";
const T = 1_000_000;
const newJob = (id: string, text = `Job ${id}`) => ({ id, text, to: "teammates.writer", toName: "Writer", codeWith: null });
const play = (night: Night, ...edits: (Edit | Heard)[]) => edits.reduce(apply, night);
const add = (id: string, text?: string): Edit => ({ do: "add", job: newJob(id, text), at: T });
const start: Edit = { do: "start", at: T };
const filed = (id: string, turn = 1): Edit => ({ do: "filed", id, turn, taskId: `task-${id}-${turn}` });
const ended = (id: string, how: "completed" | "errored" | "cancelled" = "completed", said = "The answer.", turn = 1): Heard => ({ do: "ended", id, turn, taskId: `task-${id}-${turn}`, ending: { how, said, at: T + 60_000 } });
const sign = (id: string, as: "done" | "blocked" | "needs", line = "One line.", turn = 1): Heard => ({ do: "sign", taskId: `task-${id}-${turn}`, as, line });
const jobOf = (night: Night, id: string): Job => night.jobs.find((one) => one.id === id)!;
const running: Live = { id: "task-a-1", labels: [], status: "running", startedAt: T, completedAt: null, waits: [] };
const at = (night: Night, id: string, live?: Live, now = T + 61_000) => see(night, jobOf(night, id), live, now);

afterEach(closePlugins);

describe("the rules of a night", () => {
  it("starts once, so two windows never hand the same jobs over", () => {
    const night = play(NO_NIGHT, add("a"), start);
    expect(() => apply(night, start)).toThrow("already started");
    expect(() => apply(night, { do: "hand", id: "a", turn: 0, at: T + 1_000 })).toThrow("just being handed over");
    // The window that took it went away: the job is offered again.
    expect(at(night, "a", undefined, T + HAND_OVER_MS + 1).is).toBe("unsent");
    expect(apply(night, { do: "hand", id: "a", turn: 0, at: T + HAND_OVER_MS + 1 }).jobs).toHaveLength(1);
  });

  it("refuses what a card can't hold, in words", () => {
    expect(() => apply(NO_NIGHT, start)).toThrow("The tray is empty.");
    expect(() => apply(NO_NIGHT, add("a", "  "))).toThrow("Say what should be done.");
    expect(() => apply(NO_NIGHT, add("a", "x".repeat(LONGEST.text + 1)))).toThrow("too long");
    expect(() => play(NO_NIGHT, add("a", "Same  thing"), add("b", "same thing"))).toThrow("Writer already has that job.");
    const full = play(NO_NIGHT, ...Array.from({ length: MOST_JOBS }, (_, i) => add(`j${i}`)));
    expect(() => apply(full, add("more"))).toThrow(`holds ${MOST_JOBS} jobs`);
    expect(() => play(NO_NIGHT, add("a"), start, filed("a"), { do: "clear" })).toThrow("still open");
  });

  it("keeps an ending that was heard before the hand-over came through, and drops a late one from an earlier turn", () => {
    const quick = play(NO_NIGHT, add("a"), start, ended("a"), filed("a"));
    expect(jobOf(quick, "a").ending?.said).toBe("The answer.");
    const again = play(quick, sign("a", "blocked"), { do: "hand", id: "a", turn: 1, at: T }, filed("a", 2));
    expect(jobOf(again, "a")).toMatchObject({ turn: 2, ending: null, signed: null });
    expect(apply(again, ended("a"))).toBe(again);
  });

  it("never pairs the ending of one task with another", () => {
    const night = play(NO_NIGHT, add("a"), start, ended("a"));
    expect(apply(night, { do: "filed", id: "a", turn: 1, taskId: "another" })).toBe(night);
  });

  it("keeps the first of two tasks filed for the same hand-over, and the ending of the other out", () => {
    // A window that stalled for longer than its claim files after another one did. It must see it lost, so it stops its own.
    const night = play(NO_NIGHT, add("a"), start, filed("a"));
    expect(apply(night, { do: "filed", id: "a", turn: 1, taskId: "late" })).toBe(night);
    expect(apply(night, { ...ended("a", "cancelled", ""), taskId: "late" } as Heard)).toBe(night);
  });

  it("refuses an answer to a question that was answered in another window", () => {
    const moved = play(NO_NIGHT, add("a"), start, filed("a"), ended("a"), filed("a", 2), ended("a", "completed", "Again.", 2));
    expect(() => apply(moved, { do: "hand", id: "a", turn: 1, at: T })).toThrow("moved on");
  });

  it("finds a job's task by its label when the save that named it was lost", () => {
    const asked = jobOf(play(NO_NIGHT, add("a"), start, filed("a"), ended("a"), sign("a", "needs")), "a");
    const followUp = { ...running, id: "task-a-2", labels: [labelOf("a", 2)] };
    // The old question must not come back while its answer is being worked on.
    expect(caughtUp(asked, [followUp])).toMatchObject({ turn: 2, taskId: "task-a-2", ending: null, signed: null });
    expect(caughtUp(asked, [{ ...followUp, labels: [labelOf("b", 2)] }])).toBe(asked);
  });

  it("follows a job that was tried again in Teammates, and waits for an ending it hasn't heard", () => {
    const failed = play(NO_NIGHT, add("a"), start, filed("a"), ended("a", "errored", "No key."));
    expect(at(failed, "a", running).is).toBe("working");
    const open = play(NO_NIGHT, add("a"), start, filed("a"));
    // Never "finished without an answer": the answer is only late.
    expect(at(open, "a", { ...running, status: "done", completedAt: T }, T + CHECK_MS * 5).is).toBe("checking");
  });

  it("reads the words of a coding run, never its record", () => {
    expect(wordsOf({ branch: "x", commits: 2, answer: "The tests pass." })).toBe("The tests pass.");
    expect(wordsOf("Plain")).toBe("Plain");
    expect(wordsOf({ branch: "x" })).toBe("");
  });

  it("never lets a failed task be signed off as done", () => {
    const failed = play(NO_NIGHT, add("a"), start, filed("a"), ended("a", "errored", "No key."));
    expect(() => apply(failed, sign("a", "done"))).toThrow("isn't done");
    expect(at(failed, "a")).toMatchObject({ is: "blocked", line: "No key." });
  });

  it("says nobody checked an answer when Owl never did", () => {
    const night = play(NO_NIGHT, add("a"), start, filed("a"), ended("a", "completed", "## Result\n**It works.**"));
    expect(at(night, "a").is).toBe("checking");
    expect(at(night, "a", undefined, T + 60_000 + CHECK_MS)).toMatchObject({ is: "unchecked", line: "Result" });
    expect(tally([at(night, "a", undefined, T + 60_000 + CHECK_MS)])).toBe("1 finished, not checked");
  });

  it("puts what needs the user first, and turns the sky once nothing moves", () => {
    const night = play(NO_NIGHT, add("a"), add("b"), add("c"), start, ...["a", "b", "c"].map((id) => filed(id)), ended("a"), sign("a", "done"), ended("b"), sign("b", "blocked"));
    const wait = { id: "q", takes: "words", prompt: "Which one?", since: T, sessionId: "s", run: null } as const;
    const live = (waits: Live["waits"]): Live => ({ ...running, waits });
    const working = night.jobs.map((job) => at(night, job.id, job.id === "c" ? live([]) : undefined));
    expect([skyOf(night, working), tally(working)]).toEqual(["night", "1 done, 1 blocked, 1 still going"]);
    const morning = night.jobs.map((job) => at(night, job.id, job.id === "c" ? live([wait]) : undefined));
    expect(skyOf(night, morning)).toBe("dawn");
    expect(inOrder(morning).map((one) => one.job.id)).toEqual(["c", "b", "a"]);
    expect(tally(morning)).toBe("1 done, 1 blocked, 1 needs you");
  });

  it("sends a job back with the user's answer, or with what stopped it", () => {
    const job = jobOf(play(NO_NIGHT, add("a", "Write it"), start, filed("a"), ended("a"), sign("a", "blocked", "No key.")), "a");
    expect(goOn(job, " Use mine ")).toBe("The user's answer: Use mine\n\nGo on with the job: Write it");
    expect(goOn(job, undefined)).toContain("No key.");
  });
});

describe("night-shift plugin", () => {
  const edit = async (client: Client, one: Record<string, unknown>, action = "edit") => (await client.flow(SLUG).send(action, { edit: one }, { sessionId: "night-shift-test" })).result({ pollMs: 50 });
  const shown = async (client: Client) => (await client.view(viewRef(SLUG, "show"), {} as never)).value as Night;

  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  }, 30_000);

  it("keeps a night per user and over a restart, and takes no ending from a screen", async () => {
    let app = await openPlugin(SLUG);
    await edit(app.client(), { do: "add", job: newJob("a") });
    await edit(app.client(), { do: "start" });
    // The server says when, whatever the screen sends.
    expect(Math.abs((await shown(app.client())).startedAt! - Date.now())).toBeLessThan(60_000);
    expect((await edit(app.client(), { do: "sign", taskId: "x", as: "done", line: "Done" })).status).not.toBe("completed");
    expect((await shown(app.client("bob"))).jobs).toEqual([]);
    app = await app.restart();
    expect((await shown(app.client())).jobs.map((job) => job.text)).toEqual(["Job a"]);
  }, 30_000);

  it("gives Owl's tools to nobody else, and Owl only the teammates it names", async () => {
    const { resolver, calls } = nightModel();
    const app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    for (const worker of [OWL, "teammates.writer", "teammates.chief-of-staff"]) {
      const session = await workforce.ensureWorkerSession({ worker });
      const { requestId } = await workforce.send(session.id, "Hello");
      await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
      expect([worker, calls.at(-1)!.tools.some((tool) => /NightJob/.test(tool))]).toEqual([worker, worker === OWL]);
      if (worker !== OWL) continue;
      // Owl leading everyone would make it the teammate other features take for the team's lead.
      const { delegates } = (await app.client().view(viewRef(session.flowId ?? session.flowKind, "delegates"), {} as never, { sessionId: session.id })).value as { delegates: { worker: string }[] };
      expect(delegates.map((one) => one.worker).sort()).toEqual(["teammates.researcher", "teammates.writer"]);
    }
  }, 30_000);
});
