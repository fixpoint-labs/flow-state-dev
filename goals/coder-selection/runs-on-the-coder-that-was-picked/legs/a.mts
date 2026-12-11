/**
 * Leg a on the Teammates lab: a person's pick reaches the run. The rows built
 * here are the ones no child goal grades whole: a2 (after a reload the pick is
 * still the conversation's, on the server and in the composer of a real
 * browser), a3 (with nobody picking, the app's one default decides the coder,
 * and a hire can't name one) and a6 (a pick the server won't store stores
 * nothing), the last so the closure's `accept-any-fields` control has a row
 * to turn red in this process.
 *
 * The lab is served by `fsdev dev` (`lab/lab.config.mts`) with every coder
 * scripted, driven over HTTP through the public client. Each coding task is
 * read three ways: the stored task, the run's record (its session's
 * `codingRun`) and the scripted coder's own answer. Tasks are filed through
 * the board action a screen uses, so no grade turns on a model; the one send
 * that carries the pick does start a turn of Lead's on the lab's default
 * model, and nothing graded reads it.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClientHttpError } from "@flow-state-dev/client";
import { harnessModelsViewRef } from "@flow-state-dev/harness-manager/browser";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { repoPath, stopProcessGroup } from "../../../lib/index.mts";
import { launchChromium } from "../../../lib/playwright.mts";
import { itemsOf, signedInClient, sleep, startTeammates, type Fsd } from "../../../teammates-lab/lab.mts";
import type { Leg } from "../rows.mts";

const USER = "u_closure";
const INTRUDER = "u_other";
const LEAD = "teammates.chief-of-staff";
const CODER = "teammates.coder";
const BOARD = "tasks";
const CONFIG = repoPath("goals", "coder-selection", "runs-on-the-coder-that-was-picked", "lab", "lab.config.mts");
const ENDED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled"]);
/** The harness label the composer shows, by id. */
const LABELS: Record<string, string> = { codex: "Codex", cursor: "Cursor", "claude-code": "Claude Code" };

type Pick = { harness: string; model?: string };
type Session = { id: string; flowKind: string; flowId?: string; state?: Record<string, unknown> };
type Row = { id: string; assignee?: string; status: string; run?: { sessionId: string } | null };
/** One coding task as the three reads show it. */
type Ran = { id: string; stored: Pick & { plan?: unknown }; record: (Pick & { plan?: unknown }) | undefined; report: (Pick & { access: string }) | undefined };

const flowOf = (session: Session) => session.flowId ?? session.flowKind;
const sessionOf = async (fsd: Fsd, id: string) => (await fsd.sessions.get(id)) as Session;
const pickOn = async (fsd: Fsd, id: string) => (await sessionOf(fsd, id)).state?.codeWith as Pick | undefined;
const modelId = (model: unknown) => (typeof model === "string" ? model : (model as { id?: string } | undefined)?.id);
const shown = (ran: Ran | undefined) => (ran === undefined ? "no task" : `stored ${JSON.stringify(ran.stored)}, record ${JSON.stringify(ran.record)}, report ${JSON.stringify(ran.report)}`);

/** Wait until none of the user's requests has been open for 10 s, five minutes at most. */
async function quiet(fsd: Fsd): Promise<void> {
  for (let waited = 0, still = 0; waited < 5 * 60_000 && still < 10_000; waited += 1_000) {
    let running = 0;
    for (const { id } of (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>) {
      running += (await fsd.sessions.requests(id, { limit: 50 })).filter((request) => !ENDED.has(String(request.status))).length;
    }
    still = running === 0 ? still + 1_000 : 0;
    await sleep(1_000);
  }
}

/** One board action on `session`, and its output. */
async function act(fsd: Fsd, session: Session, action: string, input: unknown): Promise<any> {
  const sent = await fsd.flow(flowOf(session)).send(action, input, { sessionId: session.id });
  await sent.wait({ timeoutMs: 60_000 });
  const requests = await fsd.sessions.requests(session.id, { limit: 100, includeResultOutput: true });
  return requests.find((request) => request.id === sent.id)?.result?.output;
}

/** File one coding task on Lead's board, as a screen does, with no pick of its own, and read it three ways once its coder has answered. */
async function fileAndRead(fsd: Fsd, lead: Session, title: string): Promise<Ran | undefined> {
  const filed = await act(fsd, lead, `createTask_${BOARD}`, { assignee: CODER, title, goal: `${title}, and commit it.` });
  if (filed?.ok !== true) throw new Error(`setup: the coding task wasn't filed: ${JSON.stringify(filed)}`);
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(1_000)) {
    const row = ((await fsd.view(taskListViewRef(flowOf(lead), BOARD), {}, { sessionId: lead.id })).value as Row[]).find((r) => r.id === filed.taskId);
    const runSession = row?.run?.sessionId;
    if (runSession == null) continue;
    const report = /Ran as (\S+), model (\S+), access (\S+?)\./.exec(JSON.stringify(await itemsOf(fsd, runSession)));
    if (report === null) continue;
    const whole = await act(fsd, lead, `getTask_${BOARD}`, { id: filed.taskId });
    const input = ((whole?.task ?? whole)?.input ?? {}) as { harness?: string; model?: unknown; plan?: unknown };
    const record = (await sessionOf(fsd, runSession)).state?.codingRun as { harness: string; model?: unknown; plan?: unknown } | undefined;
    return {
      id: filed.taskId,
      stored: { harness: String(input.harness), ...(modelId(input.model) === undefined ? {} : { model: modelId(input.model)! }), plan: input.plan },
      record: record === undefined ? undefined : { harness: record.harness, ...(modelId(record.model) === undefined ? {} : { model: modelId(record.model)! }), plan: record.plan },
      report: { harness: report[1]!, ...(report[2] === "none" ? {} : { model: report[2]! }), access: report[3]! },
    };
  }
  return undefined;
}

/** What a post with `fields` on `sessionId` came to, as a line that names no session. */
async function posted(fsd: Fsd, flow: string, sessionId: string, fields: Record<string, unknown>, line: string): Promise<string> {
  try {
    const sent = await fsd.flow(flow).send("respond", { message: line, fields }, { sessionId });
    const settled = await sent.result();
    return `settled ${settled.status}: ${JSON.stringify(settled.error ?? null)}`.replaceAll(sessionId, "<session>");
  } catch (error) {
    const said = error instanceof ClientHttpError ? `${error.status} ${JSON.stringify((error as { body?: unknown }).body ?? error.message)}` : String(error);
    return said.replaceAll(sessionId, "<session>");
  }
}

/** A working folder with one commit, as a coding run's checkout is cut from one. */
function workingFolder(dir: string): string {
  const workdir = join(dir, "workdir");
  mkdirSync(workdir, { recursive: true });
  writeFileSync(join(workdir, "README.md"), "# The team\n");
  writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=goal@example.test", "-c", "user.name=Goal", ...args], { cwd: workdir });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return workdir;
}

export const legA: Leg = async ({ check, tell, dir, evidence }) => {
  const control = process.env.GOAL_CONTROL ?? "";

  // ── The lab on codex as its one default: a3's first half, a6, then a2. ──
  {
    const at = join(dir, "codex");
    mkdirSync(at, { recursive: true });
    const lab = await startTeammates(at, USER, { TEAMMATES_HARNESS: "codex" }, workingFolder(at), undefined, undefined, CONFIG);
    try {
      const me = signedInClient(USER, lab.origin);
      const workforce = createWorkforceClient(me);
      const lead = (await workforce.ensureWorkerSession({ worker: LEAD })) as Session;

      // a3: a new conversation, no pick ever sent; the app's one default decides.
      const byDefault = tell.over("a3 · codex as the default · the task", [await fileAndRead(me, lead, `Add a line to A3-${randomInt(1e6)}.md`)].filter((r) => r !== undefined));
      const ran = byDefault[0];
      const onDefault = (r: Ran | undefined, id: string) =>
        r !== undefined &&
        [r.stored, r.record, r.report].every((read) => read?.harness === id && read.model !== `${id}-m2`) &&
        r.stored.plan !== true &&
        r.record?.plan !== true &&
        r.report?.access !== "read-only";
      check("a3", onDefault(ran, "codex"), `with TEAMMATES_HARNESS=codex and no pick, a coding task runs on codex and its own default model, plan off (${shown(ran)})`);
      evidence.push(`a3 codex default: ${shown(ran)}`);

      // a6: a pick the server won't store stores nothing, field or line.
      const refusals: Array<[string, Record<string, unknown>]> = [
        ["a harness that isn't filled", { codeWith: { harness: "devin" } }],
        ["a value that doesn't parse", { codeWith: { harness: 42 } }],
        ["a model its harness didn't list", { codeWith: { harness: "codex", model: "gpt-0" } }],
        ["an undeclared field", { repository: "acme/app" }],
        ["a server-written field", { codingRun: { harness: "codex" } }],
      ];
      for (const [what, fields] of refusals) {
        const line = `refused-line-${randomInt(1e9)}`;
        const outcome = await posted(me, flowOf(lead), lead.id, fields, line);
        await quiet(me);
        const held = await pickOn(me, lead.id);
        const stored = JSON.stringify(await itemsOf(me, lead.id)).includes(line);
        check("a6", !/^settled completed/.test(outcome) && held === undefined && !stored, `a send naming ${what} is refused and stores neither a pick nor its line (${outcome.slice(0, 160)}; pick ${JSON.stringify(held)}; line stored ${stored})`);
      }
      const them = signedInClient(INTRUDER, lab.origin);
      const line = `intruder-line-${randomInt(1e9)}`;
      const onMine = await posted(them, flowOf(lead), lead.id, { codeWith: { harness: "codex" } }, line);
      const never = `wks_${"0".repeat(40)}`;
      const onNone = await them.sessions.get(never).then(
        () => "read",
        (error: unknown) => (error instanceof ClientHttpError ? `${error.status} ${JSON.stringify((error as { body?: unknown }).body ?? error.message)}` : String(error)).replaceAll(never, "<session>"),
      );
      check("a6", onMine === onNone && onMine.startsWith("404 ") && (await pickOn(me, lead.id)) === undefined && !JSON.stringify(await itemsOf(me, lead.id)).includes(line), `a second user's post answers what an unknown session does, and stores nothing (${onMine.slice(0, 120)} vs ${onNone.slice(0, 120)})`);

      // a2: one send carries the pick (Codex and the model it doesn't default to); a fresh client and a reloaded page read it.
      const models = (await me.view(harnessModelsViewRef(), { harness: "codex" })).value;
      if (models.list.status !== "models" || models.list.models.length < 2) throw new Error(`setup: codex lists no two models: ${JSON.stringify(models)}`);
      const want: Pick = { harness: "codex", model: models.list.models.find((model) => !model.isDefault)!.id };
      const said = "Nothing to do yet: reply with the one word ok.";
      // Under the child's `text-line` control the composer's old line goes instead: the coder in words, no fields.
      if (control === "text-line") await workforce.send(lead.id, `${said}\n\nCoding harness: ${LABELS.codex}`, {});
      else await workforce.send(lead.id, said, { fields: { codeWith: want } });
      await quiet(me);
      const fresh = signedInClient(USER, lab.origin);
      const held = await pickOn(fresh, lead.id);
      check("a2", JSON.stringify(held) === JSON.stringify(want), `a fresh client reads the conversation's pick as ${JSON.stringify(want)} (read ${JSON.stringify(held)})`);
      const after = await fileAndRead(fresh, lead, `Add a line to A2-${randomInt(1e6)}.md`);
      check("a2", after !== undefined && [after.stored, after.record, after.report].every((read) => read?.harness === want.harness && read.model === want.model), `a task filed after the pick, with none of its own, runs on it (${shown(after)})`);

      // The composer in a real browser, loaded and then reloaded: Code with shows the pick, not the default.
      const browser = await launchChromium();
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const picker = page.locator('button[aria-label^="Code with "]');
        await page.goto(lab.origin);
        await picker.first().waitFor({ timeout: 60_000 });
        await page.reload();
        await picker.first().waitFor({ timeout: 60_000 });
        // The label settles once the conversation's state has been read.
        let label = "";
        for (const until = Date.now() + 20_000; Date.now() < until; await sleep(500)) {
          label = (await picker.first().getAttribute("aria-label")) ?? "";
          if (label.includes(LABELS.codex!) && label.includes(want.model!)) break;
        }
        tell.over("a2 · the composer's Code with after a reload", [label]);
        check("a2", label.startsWith(`Code with ${LABELS.codex}, ${want.model}`), `after a reload the composer's Code with shows ${LABELS.codex} and ${want.model}, not the default (it reads ${JSON.stringify(label)})`);
        evidence.push(`a2 after a reload the composer reads ${JSON.stringify(label)}; the next task ran ${shown(after)}`);
      } finally {
        await browser.close();
      }
    } finally {
      stopProcessGroup(lab.child);
    }
  }

  // ── The lab again, on claude-code, nothing else changed: a3's second half and the hire. ──
  {
    const at = join(dir, "claude-code");
    mkdirSync(at, { recursive: true });
    const lab = await startTeammates(at, USER, { TEAMMATES_HARNESS: "claude-code" }, workingFolder(at), undefined, undefined, CONFIG);
    try {
      const me = signedInClient(USER, lab.origin);
      const workforce = createWorkforceClient(me);
      const lead = (await workforce.ensureWorkerSession({ worker: LEAD })) as Session;
      const ran = await fileAndRead(me, lead, `Add a line to A3B-${randomInt(1e6)}.md`);
      tell.over("a3 · claude-code as the default · the task", [ran].filter((r) => r !== undefined));
      check(
        "a3",
        ran !== undefined && [ran.stored, ran.record, ran.report].every((read) => read?.harness === "claude-code" && read.model !== "claude-code-m2") && ran.report?.access !== "read-only",
        `with TEAMMATES_HARNESS=claude-code and nothing else changed, the same task runs on claude-code and its own default model (${shown(ran)})`,
      );
      // A teammate hired with a harness setting gets none: the coder is the conversation's pick or the app's default, never a teammate's.
      const hired = await workforce
        .hire({ id: `pat-${randomInt(1e6)}`, name: "Pat", description: "Helps.", instructions: "You help.", settings: { harness: "codex" } })
        .then((done) => ({ id: done.id }), (error: Error) => ({ refused: error.message }));
      const row = "id" in hired ? (await workforce.roster()).find((entry) => entry.id === hired.id) : undefined;
      check("a3", "refused" in hired ? /sets "harness", which flow "agent" no longer takes/.test(hired.refused) : row !== undefined && !JSON.stringify(row).includes('"harness"'), `a teammate hired with a harness setting is refused naming it, or has none on its roster row (${"refused" in hired ? `refused: ${hired.refused.slice(0, 160)}` : JSON.stringify(row).slice(0, 300)})`);
      evidence.push(`a3 claude-code default: ${shown(ran)}; hire ${"refused" in hired ? `refused: ${hired.refused.slice(0, 200)}` : "stored with no harness"}`);
    } finally {
      stopProcessGroup(lab.child);
    }
  }
};
