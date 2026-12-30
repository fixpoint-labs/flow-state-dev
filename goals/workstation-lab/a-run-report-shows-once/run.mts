/**
 * Goal check: a coding run's report reads one way on every Workstation surface,
 * and each popup shows its task's latest report once, on top, with every
 * earlier round and earlier task one line away (FIX-3019). What this run
 * proves is `goal.md` beside it.
 *
 * Model-free: `fsdev dev --app @flow-state-dev/workstation/app` on a fresh store,
 * every coding run on harness-manager's scripted coder (`GOAL_HARNESS=stub`),
 * no model credential. The scripted coder's last
 * message is the fixture's answer for that round: a scratch patch has it read
 * the file this goal writes before each round, and stamp the file it commits,
 * so a revise round commits too. The surfaces are the lab's own components,
 * drawn over the live lab by `../screen.mts` in happy-dom, plus the registry
 * review card as Shift Manager mounts it.
 *
 * The fixture patches apply on every run: a plain run re-runs this file under them, and each
 * control's patches carry them too. One check, its tags `--list` names.
 *
 * Controls (same command), each a scratch patch:
 *   GOAL_CONTROL=whole-session-feed  the popup reads every item of the run session; must FAIL shown-once (reachable red too)
 *   GOAL_CONTROL=split-by-request    rounds split at the request, not the review stop; must FAIL shown-once (reachable red too)
 *   GOAL_CONTROL=head-cut            a long answer keeps its head, not its report; must FAIL one-way
 *
 * Run: pnpm tsx --tsconfig "$PWD/goals/workstation-lab/tsconfig.screen.json" goals/workstation-lab/a-run-report-shows-once/run.mts
 *      (it resolves the lab's `@/` imports, by an absolute path the lab it starts inherits)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { createClient } from "@flow-state-dev/client";
import { codingBoardViewRef, reviewDetail, runReport, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef, type InboxHold, type InboxTaskInput } from "@flow-state-dev/orchestration/inbox";
import { conversationLines, FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { LineContext } from "../../../packages/ui/registry/components/conversation-lines.tsx";
import { ReviewSuspension } from "../../../packages/ui/registry/components/review-hold.tsx";
import { SessionOverlayArea, SessionOverlayProvider } from "../../../packages/ui/registry/components/session-overlay.tsx";
import { Line, workstationRenderers } from "../../../packages/workstation/src/components/lines.tsx";
import { PopupView } from "../../../packages/workstation/src/components/Popups.tsx";
import { WaitingCard } from "../../../packages/workstation/src/components/WaitingCard.tsx";
import { lookOf } from "../../../packages/workstation/src/lib/looks.ts";
import { goalTmpDir, loadFixture, runPatchedGoal, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { itemsOf, sleep, startWorkstation } from "../lab.mts";
import { drawInLab } from "../screen.mts";

type Fixture = {
  filer: string;
  coder: string;
  task: { title: string; goal: string };
  revise: string;
  followUp: { title: string; goal: string };
  filler: { line: string; times: number };
  answers: { one: string; two: string; followUp: string };
};
const fixture = loadFixture<Fixture>(import.meta.url);
const filler = Array.from({ length: fixture.filler.times }, (_, i) => fixture.filler.line.replace("{n}", String(i + 1))).join("\n");
const ANSWERS = { one: fixture.answers.one, two: fixture.answers.two.replace("{filler}", filler), followUp: fixture.answers.followUp };

const USER = "u_goal";
const BOARD = "tasks";
const SETTLE_MS = 120_000;

/** The fixture's plumbing, on every run: the scripted coder's last message is the round's answer, and each round commits. */
const FIXTURE_PATCHES: ModulePatch[] = [
  {
    module: "packages/harness-manager/src/scripted-harness.ts",
    from: String.raw`finalMessage: \(run\) => scriptedReport\(run, reportsAs\),`,
    to: `finalMessage: () => process.getBuiltinModule("node:fs").readFileSync(process.env.GOAL_FINAL_FILE, "utf8"),`,
  },
  {
    module: "packages/harness-manager/src/scripted-harness.ts",
    from: String.raw`\$\{taskLine\(run\.prompt\)\}\\n\``,
    to: "${taskLine(run.prompt)} ${Date.now()}\\n`",
  },
];
/** Each control's own patch, on top of the fixture's. */
const CONTROLS: Record<string, ModulePatch[]> = {
  "whole-session-feed": [
    { module: "packages/workstation/src/lib/task-rounds.ts", from: String.raw`return items\.filter\(\(item\) => own\.has\(item\.requestId\)\);`, to: "return [...items];" },
  ],
  "split-by-request": [
    {
      module: "packages/harness-manager/src/review-rounds.ts",
      from: String.raw`for \(const item of items\) \{\s*open\.push\(item\);\s*if \(isStop\(item\)\) \{\s*rounds\.push\(\{ items: open, stop: stopOf\(item\) \}\);`,
      to: "for (const [i, item] of items.entries()) { open.push(item); if (items[i + 1] !== undefined && items[i + 1].requestId !== item.requestId) { rounds.push({ items: open, stop: isStop(item) ? stopOf(item) : null });",
    },
  ],
  "head-cut": [{ module: "packages/harness-manager/src/run-report.ts", from: String.raw`if \(at <= 0\) return message\.slice\(0, max\);`, to: "return message.slice(0, max);" }],
};
// A plain run re-runs this file with the fixture's patches applied as it loads; a control's run is re-run by the DSL, under its own.
if ((process.env.GOAL_CONTROL ?? "") === "" && process.env.GOAL_MODULE_PATCH === undefined && !process.argv.includes("--list")) {
  process.exit(runPatchedGoal({ patches: FIXTURE_PATCHES, scratch: goalTmpDir("a-run-report-shows-once-fixture"), label: "fixture patches:", verify: "unless-usage-error" }).status);
}

type BoardTask = InboxTaskInput & { attempts?: number; error?: string | null; run?: { sessionId: string; requestId?: string } | null };
type Part = { part: string; text: string };

/** What a reader sees of text: no white space, so Markdown's line breaks and a check's two halves compare as written. */
const flat = (text: string) => text.replace(/\s+/g, "");
const firstLine = (text: string | null | undefined) => (text ?? "").split("\n").find((line) => line.trim() !== "")?.trim() ?? "";

/** The fixture answer's own parts, in its order: what every surface must draw, whatever its density. */
function partsOf(answer: string): Part[] {
  const report = runReport(answer)!;
  const parts: Part[] = [];
  if (report.lead !== null) parts.push({ part: "lead", text: firstLine(report.lead) });
  if (report.changed !== null) parts.push({ part: "changed", text: firstLine(report.changed) });
  for (const check of report.checks) for (const half of check.text.split(/\s[—–]\s/)) parts.push({ part: "checks", text: half });
  for (const note of report.notes) parts.push({ part: "notes", text: note });
  for (const extra of report.extra) parts.push({ part: "extra", text: extra.heading }, { part: "extra", text: firstLine(extra.text) });
  return parts;
}
/** Each fixture answer's What changed, first line: the text a screen must show once. */
const changedOf = (answer: string) => firstLine(runReport(answer)!.changed);

/**
 * The parts `root`'s report draws that `parts` names, in order: `[]` when each
 * is there, after the one before it; else what is missing or out of order.
 */
function oneWay(root: Element | null, parts: readonly Part[]): string[] {
  const report = root?.matches("[data-run-report]") ? root : root?.querySelector("[data-run-report]");
  if (report == null) return ["no run report drawn"];
  const drawn = flat(report.textContent ?? "");
  const wrong: string[] = [];
  let from = 0;
  for (const { part, text } of parts) {
    const at = drawn.indexOf(flat(text), from);
    if (at < 0) wrong.push(`${part} "${text.slice(0, 60)}" ${drawn.includes(flat(text)) ? "out of order" : "missing"}`);
    else from = at + flat(text).length;
  }
  const order = [...report.querySelectorAll("[data-report-part]")].map((el) => el.getAttribute("data-report-part"));
  const want = [...new Set(parts.map((p) => p.part))];
  if (order.join() !== want.join()) wrong.push(`parts drawn ${order.join(",")}, the answer's ${want.join(",")}`);
  return wrong;
}
const count = (root: Element, text: string) => flat(root.textContent ?? "").split(flat(text)).length - 1;

/** Poll `read` until it returns a value, or `ms` pass. */
async function until<T>(read: () => T | null | undefined | false, ms = 20_000): Promise<T | undefined> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const value = read();
    if (value !== null && value !== undefined && value !== false) return value;
  }
  return undefined;
}

/** Click each closed "Round N report" line in `root`, so what they hold is read too. */
async function unfoldRounds(root: Element): Promise<number> {
  const lines = [...root.querySelectorAll("[data-round] > button[aria-expanded='false']")] as HTMLElement[];
  for (const line of lines) line.click();
  await sleep(200);
  return lines.length;
}

await goal("workstation-lab › a run report shows once", { model: "n/a", issue: "FIX-3019" })
  .control("whole-session-feed", { patches: [...FIXTURE_PATCHES, ...CONTROLS["whole-session-feed"]!], mustFail: ["shown-once"], alsoRed: ["reachable"] })
  .control("split-by-request", { patches: [...FIXTURE_PATCHES, ...CONTROLS["split-by-request"]!], mustFail: ["shown-once"], alsoRed: ["reachable", "one-way"] })
  .control("head-cut", { patches: [...FIXTURE_PATCHES, ...CONTROLS["head-cut"]!], mustFail: ["one-way"], alsoRed: ["shown-once"] })
  .it("a run's report reads one way on every surface, and each popup shows its latest report once, on top", async ({ scratch: SCRATCH, fail, over, evidence }) => {
    const notes: string[] = [];
    /** Where the scripted coder reads its next last message. */
    const FINAL = join(SCRATCH, "final-message.md");
    // A checkout with one commit, so a run has a HEAD to cut its branch from, that ignores `.flow-state/data/`.
    const workdir = join(SCRATCH, "workdir");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(join(workdir, "settings.ts"), "export const retry = 3;\n");
    writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Start the settings");
    const lab = await startWorkstation(SCRATCH, USER, { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200", AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "", CURSOR_API_KEY: "", GOAL_FINAL_FILE: FINAL }, workdir);
    const drawn: Array<{ close(): void }> = [];
    const draw = (node: ReactNode) => {
      const view = drawInLab(fsd, createElement(SessionOverlayProvider, null, createElement(SessionOverlayArea, null, node)));
      drawn.push(view);
      return view;
    };
    const fsd = createClient({ userId: USER, baseUrl: lab.origin });
    try {
      const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: fixture.filer });
      const flow = session.flowId ?? session.flowKind;
      const filer = session.id;
      const act = async (action: string, input: unknown): Promise<any> => {
        const sent = await fsd.flow(flow).send(action, input, { sessionId: filer });
        const ended = (await sent.wait()) as { id?: string };
        const requests = await fsd.sessions.requests(filer, { limit: 50, includeResultOutput: true });
        return requests.find((request) => request.id === ended.id)?.result?.output;
      };
      const taskOf = async (id: string) => ((await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: filer })).value as BoardTask[]).find((task) => task.id === id);
      const reviewOf = (task: BoardTask | undefined) => task?.holds?.find((h) => h.source.kind === "suspension" && h.ask.kind === "review");
      const settle = async (id: string, done: (task: BoardTask) => boolean) => {
        let task: BoardTask | undefined;
        for (const end = Date.now() + SETTLE_MS; Date.now() < end; await sleep(500)) {
          task = await taskOf(id);
          if (task !== undefined && done(task)) return task;
        }
        throw new Error(`setup: task ${id} never settled: ${JSON.stringify({ status: task?.status, error: task?.error, holds: task?.holds?.length })}`);
      };
      const inbox = createInboxClient(fsd);
      const runFlowOf = async (task: BoardTask) => (task.run == null ? null : await fsd.sessions.get(task.run.sessionId).then((d) => d.flowId ?? d.flowKind ?? null));
      const holdOf = async (task: BoardTask): Promise<InboxHold> => {
        const runFlow = await runFlowOf(task);
        const [item] = inboxItems({ rows: [{ ...task, board: filer, holder: { sessionId: filer, action: taskActionName("updateTask", BOARD) } }], suspensions: [], flowOf: (s) => (s === filer ? flow : runFlow) });
        const hold = item?.holds.find((h) => h.ask.kind === "review");
        if (hold === undefined) throw new Error(`setup: the Inbox reads no review on ${task.id}`);
        return hold;
      };
      const boardTask = async (taskId: string) => ((await fsd.view(codingBoardViewRef(), { sessionId: filer, taskId }, {})).value as CodingBoardTask[]).find((t) => t.id === taskId)!;
      const opened: unknown[] = [];
      const popup = (taskId: string) =>
        draw(
          createElement(PopupView, {
            popup: { kind: "task", sessionId: filer, taskId },
            nameOf: (id: string) => id,
            lookOf: (id: string) => lookOf({ id, name: id }),
            isCoding: (id: string) => id === fixture.coder,
            onClose: () => {},
            onOpen: (next: unknown) => void opened.push(next),
          }),
        );

      // ── The run: round one, a revise, round two (the long answer), Accept; then a follow-up of it, Accept.
      writeFileSync(FINAL, ANSWERS.one);
      const filed = await act(taskActionName("createTask", BOARD), { assignee: fixture.coder, ...fixture.task });
      if (filed?.ok !== true) throw new Error(`setup: createTask refused: ${JSON.stringify(filed)}`);
      const rootId: string = filed.taskId;
      const first = await settle(rootId, (r) => reviewOf(r) !== undefined);
      writeFileSync(FINAL, ANSWERS.two);
      await inbox.answerOne(await holdOf(first), { value: { verdict: "revise", words: fixture.revise } });
      const second = await settle(rootId, (r) => reviewOf(r) !== undefined && reviewOf(r)!.id !== reviewOf(first)!.id);
      const runSession = second.run!.sessionId;
      const stops = (await itemsOf(fsd, runSession)).filter((i) => i.type === "suspension" && (i as { kind?: string }).kind === "review") as Array<{ requestId?: string; data?: Record<string, unknown> }>;
      notes.push(`root: 2 review stops in ${new Set(stops.map((s) => s.requestId)).size} request(s)`);

      // ── Surfaces while round two waits on you: 1 the review popup, 4 the conversation's review line, 6 the registry card.
      const two = partsOf(ANSWERS.two);
      const one = partsOf(ANSWERS.one);
      const grade = (surface: string, wrong: string[]) => {
        for (const w of wrong) fail("one-way", `${surface}: ${w}`);
      };
      {
        const view = popup(rootId);
        const body = await until(() => view.root.querySelector("[data-run-report='full']"));
        grade("1 review popup", oneWay(body ?? null, two));
        over("1 review popup's parts", [...(body?.querySelectorAll("[data-report-part]") ?? [])].map((el) => el.getAttribute("data-report-part")));
        await until(() => view.root.querySelector("[data-round]"));
        await unfoldRounds(view.root);
        const shown = count(view.root, changedOf(ANSWERS.two));
        if (shown !== 1) fail("shown-once", `review popup: round two's What changed shows ${shown} times`);
        view.close();
      }
      {
        const task = await boardTask(rootId);
        // A review in the conversation is one line, and its report is the popup's (FIX-3075).
        let opens = 0;
        const view = draw(createElement(WaitingCard, { task, hold: await holdOf(second), sessionId: filer, who: "The coding task", answered: undefined, onAnswered: () => {}, onOpen: () => void (opens += 1) }));
        const line = await until(() => (view.root.querySelector("[data-review-loading]") === null ? view.root.querySelector("[data-review-line]") : null));
        const text = line?.textContent ?? "";
        over("4 the conversation's review line", text === "" ? [] : [text]);
        if (!text.includes(`Review: ${fixture.task.title}`)) fail("one-line", `the conversation's review line reads ${JSON.stringify(text)}, not "Review: ${fixture.task.title}"`);
        if (view.root.querySelector("[data-run-report]") !== null || count(view.root, changedOf(ANSWERS.two)) !== 0) fail("one-line", "the conversation's review line draws the report, which is the popup's");
        [...view.root.querySelectorAll("button")].find((button) => button.textContent === "Open")?.click();
        if (opens !== 1) fail("one-line", `pressing Open on the review line opened the review ${opens} times, not once`);
        view.close();
      }
      const registryCard = async (data: Record<string, unknown>, label: string, parts: Part[]) => {
        const stop = { id: "stop", type: "suspension", status: "pending", kind: "review", suspensionId: "s", requestId: "r", data } as never;
        const view = draw(createElement(ReviewSuspension, { item: stop, review: reviewDetail(data) }));
        grade(label, oneWay((await until(() => view.root.querySelector("[data-run-report]"))) ?? null, parts));
        view.close();
      };
      await registryCard(stops.at(-1)!.data!, "6 registry review card", two);

      // ── old-record: the round-one stop as stored, read back with nothing but what it holds (no report field), draws the same parts.
      const stored = JSON.parse(JSON.stringify(stops[0]!.data)) as Record<string, unknown>;
      if ("report" in stored) fail("old-record", "the stop stores a report field; a record of today's shape holds only its answer");
      delete stored.report;
      await registryCard(stored, "old-record · registry review card", one);

      // ── Accept; the follow-up runs in the same session; Accept it.
      await inbox.answerOne(await holdOf(second), { value: { verdict: "accepted" } });
      await settle(rootId, (r) => r.status === "done");
      writeFileSync(FINAL, ANSWERS.followUp);
      const followed = await act(taskActionName("createTask", BOARD), { followUpOf: rootId, ...fixture.followUp });
      if (followed?.ok !== true) throw new Error(`setup: the follow-up was refused: ${JSON.stringify(followed)}`);
      const followId: string = followed.taskId;
      const third = await settle(followId, (r) => reviewOf(r) !== undefined);
      if (third.run?.sessionId !== runSession) throw new Error(`setup: the follow-up ran in ${third.run?.sessionId}, not its root's session ${runSession}`);
      await inbox.answerOne(await holdOf(third), { value: { verdict: "accepted" } });
      await settle(followId, (r) => r.status === "done");
      notes.push("follow-up ran in its root's session");

      // ── The ended root's popup: 2 its Result, on top; its steps; round one one line; round two's report once.
      {
        const view = popup(rootId);
        const result = await until(() => view.root.querySelector("section[aria-label='Result']"));
        grade("2 Result card", oneWay(result ?? null, two));
        // Its own steps are read from the run's session, so they can follow the Result in.
        await until(() => view.root.querySelector("[data-step]:not([data-step=result])"), 5_000);
        const steps = [...view.root.querySelectorAll("[data-step]")];
        const resultAt = steps.findIndex((s) => s.getAttribute("aria-label") === "Result");
        if (resultAt !== 0) fail("result-first", `root popup: the Result is step ${resultAt} of ${steps.length}`);
        const own = steps.filter((s) => s.getAttribute("data-step") !== "result").length;
        if (own === 0) fail("reachable", "root popup: no steps of its own drawn");
        const rounds = await until(() => view.root.querySelectorAll("[data-round]").length > 0 && view.root.querySelectorAll("[data-round]"), 5_000);
        if ((rounds?.length ?? 0) !== 1) fail("reachable", `root popup: ${rounds?.length ?? 0} earlier-round lines, not 1`);
        if (view.root.querySelector("[data-earlier-task]") !== null) fail("reachable", "root popup: an earlier-task line on the first task of its run");
        if (count(view.root, changedOf(ANSWERS.one)) !== 0) fail("reachable", "root popup: round one's report drawn before its line is opened");
        await unfoldRounds(view.root);
        const round = view.root.querySelector("[data-round='1']");
        grade("Round 1 line, unfolded", oneWay(round, one));
        for (const [name, answer] of [["round two's", ANSWERS.two], ["round one's", ANSWERS.one]] as const) {
          const shown = count(view.root, changedOf(answer));
          if (shown !== 1) fail("shown-once", `root popup: ${name} What changed shows ${shown} times`);
        }
        if (count(view.root, changedOf(ANSWERS.followUp)) !== 0) fail("shown-once", "root popup: the follow-up's What changed is drawn in its root's popup");
        over("root popup's steps", steps.map((s) => s.getAttribute("data-step")));
        view.close();
      }

      // ── The follow-up's popup: its own Result on top, its root one line that opens the root's popup.
      {
        const view = popup(followId);
        const result = await until(() => view.root.querySelector("section[aria-label='Result']"));
        const followParts = partsOf(ANSWERS.followUp);
        grade("2 Result card (follow-up)", oneWay(result ?? null, followParts));
        const steps = [...view.root.querySelectorAll("[data-step]")];
        if (steps[0]?.getAttribute("aria-label") !== "Result") fail("result-first", "follow-up popup: the Result is not the first step");
        const earlier = await until(() => view.root.querySelector("[data-earlier-task]"), 5_000);
        if (earlier?.textContent !== `Earlier in this run: ${fixture.task.title}`) fail("reachable", `follow-up popup: earlier-task line reads ${JSON.stringify(earlier?.textContent ?? null)}`);
        else {
          (earlier.querySelector("button") as HTMLElement | null)?.click();
          await sleep(100);
          const went = opened.at(-1) as { taskId?: string } | undefined;
          if (went?.taskId !== rootId) fail("reachable", `follow-up popup: its earlier-task line opened ${JSON.stringify(went ?? null)}, not ${rootId}`);
        }
        await unfoldRounds(view.root);
        const shown = count(view.root, changedOf(ANSWERS.followUp));
        if (shown !== 1) fail("shown-once", `follow-up popup: its What changed shows ${shown} times`);
        for (const answer of [ANSWERS.one, ANSWERS.two]) {
          if (count(view.root, changedOf(answer)) !== 0) fail("shown-once", `follow-up popup: its root's "${changedOf(answer).slice(0, 40)}" is drawn`);
        }
        view.close();
      }

      // ── 5 the conversation's result line for the root, unfolded.
      {
        const items = (await itemsOf(fsd, filer)) as unknown as Array<{ type: string; dataType?: string; data?: { taskId?: string }; value?: { taskId?: string } }>;
        const ended = items.filter((i) => i.type === "data" && (i.value?.taskId ?? i.data?.taskId) === rootId && i.dataType === "workforce:result");
        if (ended.length === 0) fail("one-way", "5 conversation line: the conversation holds no result line for the task");
        else {
          const lines = conversationLines(ended as never, [], { renderers: workstationRenderers });
          const view = draw(
            createElement(FlowProvider, { sessionId: filer, renderers: workstationRenderers } as never, createElement(LineContext.Provider, { value: { nameOf: (id: string) => id } }, ...lines.map((line) => createElement(Line, { key: line.id, line })))),
          );
          const toggle = await until(() => view.root.querySelector("[data-line='result'] button[aria-expanded]") as HTMLElement | null, 5_000);
          toggle?.click();
          const report = await until(() => view.root.querySelector("[data-line='result'] [data-run-report='compact']"));
          grade("5 conversation line, unfolded", oneWay(report ?? null, two));
          view.close();
        }
      }
      over("lab stops", notes);
      evidence(`${notes.join("; ")}; surfaces 1, 2 (root and follow-up), 4, 5, 6, the Round 1 line and the old record each draw their answer's parts in order; each popup shows its latest What changed once`);
    } finally {
      for (const view of drawn) {
        try {
          view.close();
        } catch {
          // Already closed.
        }
      }
      stopProcessGroup(lab.child);
    }
  })
  .run();
