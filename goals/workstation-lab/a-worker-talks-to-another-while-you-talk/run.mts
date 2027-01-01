/**
 * Goal check: in the Workstation lab, you talk to lead, lead files researcher a
 * task for a fact, the task's result reaches lead while you are still talking
 * to it, and a coding task lead starts runs through Claude Code, in the
 * background, in the lab's working folder. See goal.md for the contract.
 *
 * Real path, real model, out of CI. The lab's pages are built here and served
 * by `flow-state start` over a scratch git checkout made here as its folder
 * (`flow-state init --trust`, its store in `.flow-state/data/workstation/`). One headless browser drives the
 * screen as a person would. Graded, per step:
 *
 *   1  lead answers your first line in its conversation.
 *   2  a task card "Asked researcher to …" in lead's conversation, a task on the
 *      board assigned to researcher, and no message lead → researcher in the log.
 *   3  your second line goes in before the task's result has landed; the
 *      result shows in lead's conversation from researcher after lead's answer
 *      to you, the task ended completed, and a line of lead's after it carries
 *      the held-out launch date.
 *   4  you give lead a codename, then 60 more lines, past the 50-turn window;
 *      lead answers the codename and the launch date without asking anyone,
 *      and the divider, labelled summarized, sits after both the codename
 *      line and the task's result.
 *   5  you ask for a fix; lead starts a coding task with no question and no
 *      project anywhere on the screen, the run goes through
 *      Claude Code, a worktree of the checkout gets one commit that changes the
 *      README's first line and nothing else, the checkout itself is untouched
 *      until you accept the review from its popup, which ends the task and
 *      leaves the commit on its branch, and the result lands in lead's
 *      conversation as the coding task's.
 *
 * Inputs are held out: the launch date is drawn at random and written into the
 * working folder's README, where researcher reads it, the codename is drawn at random, and the
 * README's typo is one of several.
 *
 * One check, the steps in order on one lab; each step's failures are tagged by its number (`1`
 * to `5`), and each control names the steps it must redden (`--list`).
 *
 * Run:      pnpm tsx goals/workstation-lab/a-worker-talks-to-another-while-you-talk/run.mts
 * Controls: GOAL_CONTROL=no-model | tells-not-tasks | no-summary | no-memory (see goal.md)
 */
import { execFileSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { Page } from "playwright";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { createWorkforceClient, inboxViewRef, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema } from "@flow-state-dev/workforce/browser";
import { DEFAULT_MODEL, loadFixture, stopProcessGroup, type ModulePatch, type Tell } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { serveWorkstationFolder, workstationFolder, WORKSTATION_PACKAGE } from "../lab.mts";

interface Fixture {
  port: number;
  lead: string;
  /** The name lead's `WORKER.md` declares, which the screen shows. */
  leadName: string;
  researcher: string;
  ask: string;
  second: string;
  fix: string;
  /** Step 4's first line; `{code}` is the codename drawn for the run. */
  remember: string;
  recall: string;
  codename: { colours: string[]; animals: string[]; numbers: number[] };
  fillers: string[];
  /** How many lines step 4 sends between the codename and the question: past the 50-turn window. */
  pastWindow: number;
  typos: { readme: string; wrong: string; right: string }[];
  rest: string;
  answerWithinMs: number;
  replyWithinMs: number;
  runWithinMs: number;
}

const fixture = loadFixture<Fixture>(import.meta.url);
const LAB = WORKSTATION_PACKAGE;
const MODEL = process.env.GOAL_MODEL ?? DEFAULT_MODEL;

/** A scratch patch to the lab's host, where lead's memory is composed in. */
const hostPatch = (from: string): ModulePatch => ({ module: "packages/workstation/host.mts", from, to: "" });
/**
 * Lead's file telling it to send a fact's ask as a tell, never a task: the shape this goal used to
 * prove, which steps 2 and 3 now refuse.
 */
const TELLS_NOT_TASKS_FILE = (text: string) =>
  text.replace(
    /\*\*Work is a task\.\*\*[^]*?say what changed\./,
    "**A fact is a tell.** When you need a fact, `tell` researcher what you need and never file it a task; it tells you back.",
  );
/**
 * The history summary off for lead: the built-in worker flow folds older turns into one by default,
 * and lead's file, in the goal's copy of the workers' tree, turns that section off.
 */
const NO_SUMMARY_FILE = (text: string) => text.replace(/^mixins:$/m, "defaults:\n  historySummary: false\nmixins:");

/**
 * Each control: what it changes, the steps it must redden, and any step it may
 * redden besides, with the reason in a comment. Any other red step is a leak
 * (the DSL grades it from `steps` and `mayAlso`). `skip` is step 4 under a control about another step: its 60 turns test
 * nothing there.
 */
const CONTROLS: Record<
  string,
  { patches?: ModulePatch[]; leadFile?: (text: string) => string; model?: string; steps: string[]; mayAlso?: string[]; skip?: string[] }
> = {
  // No model answers: lead's conversation holds only your own lines.
  "no-model": { model: "openai/no-such-model-goal-control", steps: ["1", "2", "3", "5"], skip: ["4"] },
  // lead's file says a fact is a tell: no task card, no task on the board, a message instead, and so
  // no result. Steps 2 and 3 have no isolating red state apart: with no task there is no result.
  "tells-not-tasks": { leadFile: TELLS_NOT_TASKS_FILE, steps: ["2", "3"], skip: ["4"] },
  // Step 3 may go red under both of these: the task's result can land late, past the step's wait.
  // Neither edit touches tasks; that is the model, not a leak.
  // No history summary: memory may still answer, but the divider can't say the earlier turns were summarized.
  "no-summary": { leadFile: NO_SUMMARY_FILE, steps: ["4"], mayAlso: ["3"] },
  // Neither memory nor the summary: nothing holds what left the window, so lead can't answer it.
  "no-memory": {
    leadFile: NO_SUMMARY_FILE,
    // Memory listed once carries its capture, so dropping the listing drops both halves.
    patches: [hostPatch(String.raw`mem\.mixin\.with\(\{[^)]*\}\)`)],
    steps: ["4"],
    mayAlso: ["3"],
  },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

/** The held-out launch date, and whether a line states it. */
function launchDate() {
  const month = pick(MONTHS.filter((m) => m !== "November"));
  const day = 2 + Math.floor(Math.random() * 26);
  const said = new RegExp(`\\b${day}(st|nd|rd|th)?\\b`);
  const monthSaid = new RegExp(`\\b${month.slice(0, 3)}`, "i");
  return { text: `${day} ${month}`, isIn: (line: string) => said.test(line) && monthSaid.test(line) };
}

/** The README after its first line: the fixture's, with the held-out launch date. */
const restWith = (date: string) => `${fixture.rest}\nThe launch date is ${date}.\n`;

/** A scratch git checkout whose README's first line has a typo; `.flow-state/data/` ignored, as a run needs. */
function scratchCheckout(dir: string, typo: Fixture["typos"][number], rest: string): string {
  const checkout = join(dir, "relay");
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, "README.md"), `${typo.readme}\n${rest}`);
  writeFileSync(join(checkout, ".gitignore"), ".flow-state/data/\n");
  git(checkout, "init", "-q", "-b", "main");
  git(checkout, "-c", "user.email=goal@example.com", "-c", "user.name=goal", "add", ".");
  git(checkout, "-c", "user.email=goal@example.com", "-c", "user.name=goal", "commit", "-q", "-m", "init");
  return checkout;
}

/** What the checkout holds, to tell whether anything on disk changed. */
function diskOf(checkout: string) {
  return {
    head: git(checkout, "rev-parse", "HEAD"),
    status: git(checkout, "status", "--porcelain"),
    worktrees: git(checkout, "worktree", "list", "--porcelain"),
    branches: git(checkout, "branch", "--list", "--format=%(refname:short) %(objectname)"),
  };
}

/** Start the lab's server over `checkout` as its folder, refusing a port something already answers on. */
async function startLab(checkout: string, env: Record<string, string>, log: string): Promise<{ child: ChildProcess; origin: string }> {
  const config = env.GOAL_WORKERS_TREE === undefined ? {} : { config: fileURLToPath(new URL("./lab.config.mts", import.meta.url)) };
  const lab = await serveWorkstationFolder({ workdir: checkout, env, port: fixture.port, log, ...config });
  if (lab.exited !== undefined) throw new Error(`the lab exited (${lab.exited}) before it answered; log: ${log}`);
  const { child, origin } = lab;
  return { child, origin };
}

// ---- reading the screen ----------------------------------------------------

const conversation = (page: Page) => page.getByRole("main", { name: "Conversation" });

interface Drawn {
  kind: string;
  label: string;
  text: string;
  status?: string;
  /** The divider's reading: "false" for an entry above it, out of lead's word-for-word view. */
  inWindow?: string;
}

/** The open conversation's entries in order, as drawn. */
async function entriesOf(page: Page): Promise<Drawn[]> {
  return await conversation(page)
    // The lab's own entries, a review's line, and the registry's lines (a run of steps and a folded brief aside).
    .locator("[data-entry], [data-review-line], [data-line]:not([data-line=steps]):not([data-line=brief])")
    .evaluateAll((els) =>
      els.map((el) => ({
        kind: (el as HTMLElement).dataset.entry ?? (el.hasAttribute("data-review-line") ? "review" : undefined) ?? (el as HTMLElement).dataset.line ?? "",
        label: el.getAttribute("aria-label") ?? el.querySelector("[aria-label]")?.getAttribute("aria-label") ?? "",
        // As shown: block breaks between the label and a Markdown body, and the label in its uppercase style.
        text: (el as HTMLElement).innerText,
        status: el.querySelector("[data-task-status]")?.textContent ?? undefined,
        inWindow: el.closest("[data-in-window]")?.getAttribute("data-in-window") ?? undefined,
      })),
    );
}

/** Read the conversation until `done` holds, or the time runs out; the last reading either way. */
async function readUntil(page: Page, done: (entries: Drawn[]) => boolean, withinMs: number): Promise<{ entries: Drawn[]; ok: boolean }> {
  let entries: Drawn[] = [];
  for (const until = Date.now() + withinMs; Date.now() < until; ) {
    entries = await entriesOf(page);
    if (done(entries)) return { entries, ok: true };
    await sleep(500);
  }
  return { entries, ok: false };
}

async function tell(page: Page, worker: string, text: string): Promise<void> {
  const box = page.getByLabel(`Message ${worker}`);
  await box.fill(text);
  await box.press("Enter");
}

/** The result line of researcher's task in lead's conversation. */
const isResult = (e: Drawn) => e.kind === "result" && e.label.toLowerCase() === `task result from ${short(fixture.researcher)}`.toLowerCase();
const userAt = (entries: Drawn[], text: string) => entries.findIndex((e) => e.kind === "user" && e.text.includes(text));
const lastUserAt = (entries: Drawn[], text: string) => entries.map((e) => e.kind === "user" && e.text.includes(text)).lastIndexOf(true);
/** The name the screen shows for a worker: its declared name, else the last part of its id. */
const short = (id: string) => (id === fixture.lead ? fixture.leadName : id.replace(/^teammates\./, ""));

/** Say `text` to lead and wait until lead has answered it and finished the turn; false when it didn't in time. */
async function turnWith(page: Page, lead: string, text: string): Promise<boolean> {
  const said = (es: Drawn[]) => es.filter((e) => e.kind === "user" && e.text.includes(text)).length;
  const before = said(await entriesOf(page));
  await tell(page, lead, text);
  // The line is drawn once its turn starts; only an answer after this copy of it counts.
  const answered = await readUntil(
    page,
    (es) => said(es) > before && es.slice(lastUserAt(es, text) + 1).some((e) => e.kind === "assistant" && e.text.trim() !== ""),
    fixture.answerWithinMs,
  );
  if (!answered.ok) return false;
  // Memory records the turn after the answer, in the same request: the next line waits for it.
  const busy = conversation(page).getByRole("status").filter({ hasText: "is answering" });
  for (const until = Date.now() + fixture.answerWithinMs; Date.now() < until && (await busy.count()) > 0; ) await sleep(250);
  if ((await busy.count()) > 0) return false;
  // "is answering" clears when the request ends, which can be before the streamed answer's last words are drawn.
  const shown = async () => (await entriesOf(page)).map((e) => e.text).join("\n");
  for (let was = await shown(), until = Date.now() + 10_000; Date.now() < until; ) {
    await sleep(1_000);
    const now = await shown();
    if (now === was) break;
    was = now;
  }
  return true;
}

/**
 * Step 4: a codename, then more lines than the window holds, then the codename
 * and the launch date asked back. Both left the window long before the
 * question, so lead answers them from what it kept, and the divider says where
 * its word-for-word reading begins.
 */
async function stepFour(
  page: Page,
  sentToResearcher: () => Promise<number>,
  date: ReturnType<typeof launchDate>,
  fail: (step: string, line: string) => void,
  evidence: string[],
  over: Tell["over"],
): Promise<void> {
  const lead = short(fixture.lead);
  const code = { colour: pick(fixture.codename.colours), animal: pick(fixture.codename.animals), number: pick(fixture.codename.numbers) };
  const codename = `${code.colour} ${code.animal} ${code.number}`;
  const remember = fixture.remember.replace("{code}", codename);
  const fillers = [...fixture.fillers].sort(() => Math.random() - 0.5);
  console.error(`goal: step 4 codename "${codename}", then ${fixture.pastWindow} lines`);
  for (const [i, line] of [remember, ...Array.from({ length: fixture.pastWindow }, (_, n) => fillers[n % fillers.length]!)].entries()) {
    if (!(await turnWith(page, lead, line))) {
      fail("4", `lead didn't finish answering line ${i + 1} of step 4 within ${fixture.answerWithinMs / 1000}s: "${line}"`);
      return;
    }
  }

  // A standing rule is in lead's view on every turn, so a codename kept as one never left it.
  const afterRemember = await entriesOf(page);
  if (afterRemember.slice(userAt(afterRemember, remember) + 1).some((e) => /Rule added/.test(e.text) && e.text.includes(code.animal))) {
    fail("4", "lead kept the codename as a standing rule, so it never left lead's view and the step tests nothing");
  }

  // Asked back, from what lead kept: a fresh task or message to researcher would answer the date without it.
  const asked = await sentToResearcher();
  if (!(await turnWith(page, lead, fixture.recall))) {
    fail("4", `lead didn't answer the question within ${fixture.answerWithinMs / 1000}s`);
    return;
  }
  const drawn = over("4 · entries drawn in lead's conversation", await entriesOf(page));
  const answer = drawn.slice(lastUserAt(drawn, fixture.recall) + 1).find((e) => e.kind === "assistant")?.text ?? "";
  const missing = [code.colour, code.animal, String(code.number)].filter((word) => !answer.toLowerCase().includes(word));
  if (missing.length > 0) fail("4", `lead's answer lacks ${missing.join(", ")} of the codename "${codename}": "${answer.slice(0, 300)}"`);
  if (!date.isIn(answer)) fail("4", `lead's answer doesn't state the launch date ${date.text}: "${answer.slice(0, 300)}"`);
  if ((await sentToResearcher()) > asked) fail("4", "lead asked researcher again (a task or a message) to answer the question");

  // The divider: labelled summarized, with the codename line and the task's result above it.
  // Read by its own name: a Markdown rule (`---`) in an answer is a separator too, drawn above it.
  const divider = conversation(page).getByRole("separator", { name: /^Earlier turns / });
  const shown = await divider.first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
  const label = shown ? await divider.first().getAttribute("aria-label") : null;
  if (!shown) fail("4", "no divider in lead's conversation");
  else if (label !== "Earlier turns summarized") fail("4", `the divider reads "${label}", not "Earlier turns summarized"`);
  const marked = await entriesOf(page);
  const codeLine = marked[userAt(marked, remember)];
  const result = marked.find(isResult);
  if (codeLine?.inWindow !== "false") fail("4", "the codename line is not above the divider, so lead may have read it word for word");
  if (result?.inWindow !== "false") fail("4", "the task's result is not above the divider, so lead may have read the date word for word");
  if (missing.length === 0 && date.isIn(answer) && label === "Earlier turns summarized") {
    evidence.push(`4: after ${fixture.pastWindow} more lines lead answered "${codename}" and ${date.text}; divider "${label}" below both`);
  }
}

// ---------------------------------------------------------------------------

await goal("workstation-lab › a worker talks to another while you talk", { model: MODEL, needs: ["AI_GATEWAY_API_KEY"] })
  .control("no-model", { mustFail: CONTROLS["no-model"]!.steps })
  .control("tells-not-tasks", { mustFail: CONTROLS["tells-not-tasks"]!.steps })
  .control("no-summary", { mustFail: CONTROLS["no-summary"]!.steps, alsoRed: CONTROLS["no-summary"]!.mayAlso })
  .control("no-memory", { patches: CONTROLS["no-memory"]!.patches, mustFail: CONTROLS["no-memory"]!.steps, alsoRed: CONTROLS["no-memory"]!.mayAlso })
  .it("you talk to lead while its task for researcher runs, past the window, and lead's coding task runs through Claude Code", async ({ scratch: dir, control: CONTROL, fail, over, evidence: record }) => {
    const control = CONTROLS[CONTROL];
    const evidence: string[] = [];
    const date = launchDate();
    const typo = pick(fixture.typos);
    const rest = restWith(date.text);
    const checkout = scratchCheckout(dir, typo, rest);
    // Where the lab puts runs: in the folder's data root.
    const runsRoot = join(checkout, ".flow-state", "data", "workstation", "runs");
    const lead = short(fixture.lead);
    const researcher = short(fixture.researcher);

    // The pages, built from this checkout, never assumed.
    execFileSync("npx", ["vite", "build", "--logLevel", "error"], { cwd: LAB, stdio: "inherit" });

    // A control that edits lead's file does it in a copy of the workers' tree, never the repository's,
    // and serves it through the goal's own config (`lab.config.mts`), over the same start hook.
    let tree: string | undefined;
    if (control?.leadFile !== undefined) {
      tree = join(dir, "workforce");
      cpSync(join(LAB, "workforce"), tree, { recursive: true });
      const file = join(tree, "teams/teammates/workers/chief-of-staff/WORKER.md");
      const original = readFileSync(file, "utf8");
      const edited = control.leadFile(original);
      if (edited === original) throw new Error(`setup: GOAL_CONTROL=${CONTROL} changed nothing in lead's file`);
      writeFileSync(file, edited);
      console.error(`GOAL_CONTROL=${CONTROL}: lead's file in ${tree} reads:\n${edited.split("\n---")[0]}`);
    }
    const env = workstationFolder(checkout, join(dir, "home"), {
      WORKSTATION_MODEL: control?.model ?? MODEL,
      WORKSTATION_USER: "you",
      ...(tree === undefined ? {} : { GOAL_WORKERS_TREE: tree }),
    });
    console.error(`goal: launch date ${date.text}; typo "${typo.wrong}"; scratch ${dir}`);

    const browser = await launchChromium();
    let server: ChildProcess | undefined;
    try {
      const lab = await startLab(checkout, env, join(dir, "server.log"));
      server = lab.child;
      const client = createClient({ userId: "you", baseUrl: lab.origin });
      const workforce = createWorkforceClient(client);
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(lab.origin);
      await page.getByLabel(`Message ${lead}`).waitFor({ timeout: 30_000 });

      /** The board's tasks on researcher, finished ones too, as the Inbox reads them. */
      const researcherTasks = async () => (await client.view(inboxViewRef, { done: true })).value.tasks.filter((t) => t.assignee === fixture.researcher);
      /** The message log, read through lead's conversation as any client reads it. */
      const log = async () => {
        const session = await workforce.ensureWorkerSession({ worker: fixture.lead });
        const rows = await readEveryCollectionPage(client.resources, session.id, WORKER_MESSAGES_RESOURCE);
        return rows.flatMap((row) => {
          const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
          return parsed.success ? [parsed.data] : [];
        });
      };

      // ---- 1 · you talk to lead ------------------------------------------------
      await tell(page, lead, fixture.ask);
      const sentAsk = Date.now();
      // Step 3's second line goes in as soon as lead has filed researcher a task, before its result can land.
      let secondSentAt: number | undefined;
      let replyBeforeSecond = false;
      const card = conversation(page).locator("[data-entry=task]").filter({ has: page.getByRole("button", { name: new RegExp(`^Asked ${researcher} to `, "i") }) });
      for (const until = sentAsk + fixture.answerWithinMs; Date.now() < until; ) {
        if ((await card.count()) > 0) {
          replyBeforeSecond = (await entriesOf(page)).some(isResult);
          await tell(page, lead, fixture.second);
          secondSentAt = Date.now();
          break;
        }
        const drawn = await entriesOf(page);
        // No task for researcher, but lead has answered: send the second line anyway, so step 3 is graded.
        if (drawn.slice(userAt(drawn, fixture.ask) + 1).some((e) => e.kind === "assistant") && Date.now() - sentAsk > 60_000) break;
        await sleep(250);
      }
      if (secondSentAt === undefined) {
        await tell(page, lead, fixture.second);
        secondSentAt = Date.now();
      }
      const one = await readUntil(
        page,
        (es) => es.slice(userAt(es, fixture.ask) + 1).some((e) => e.kind === "assistant" && e.text.trim() !== ""),
        Math.max(0, sentAsk + fixture.answerWithinMs - Date.now()),
      );
      const answers1 = over("1 · entries drawn in lead's conversation", one.entries).filter((e, i) => i > userAt(one.entries, fixture.ask) && e.kind === "assistant");
      if (userAt(one.entries, fixture.ask) < 0) fail("1", "your first line is not in lead's conversation");
      if (answers1.length === 0) fail("1", `no answer from lead after your first line within ${fixture.answerWithinMs / 1000}s`);
      else evidence.push(`1: lead answered (${answers1[0]!.text.length} chars)`);

      // ---- 2 · lead files researcher a task ---------------------------------------
      const cards = await card.count();
      if (cards === 0) fail("2", `no task card "Asked ${researcher} to …" in lead's conversation`);
      const onResearcher = (await researcherTasks()).length;
      if (onResearcher === 0) fail("2", `no task on the board assigned to ${fixture.researcher}`);
      const told = (await log()).filter((r) => r.from === fixture.lead && r.to === fixture.researcher);
      if (told.length > 0) fail("2", `lead sent researcher ${told.length} message(s) for the work: "${told[0]!.text.slice(0, 160)}"`);
      if (cards > 0 && onResearcher > 0 && told.length === 0) evidence.push(`2: task card, ${onResearcher} task(s) on researcher, no message`);

      // ---- 3 · the task's result lands while you are still talking to lead -------
      if (replyBeforeSecond) fail("3", "the task's result had landed before the second line could be sent, so this run doesn't test the step");
      const three = await readUntil(
        page,
        (es) => {
          const at = es.findIndex(isResult);
          return at >= 0 && es.slice(at + 1).some((e) => e.kind === "assistant" && date.isIn(e.text));
        },
        Math.max(0, secondSentAt + fixture.replyWithinMs - Date.now()),
      );
      const drawn3 = over("3 · entries drawn in lead's conversation", three.entries);
      const resultAt = drawn3.findIndex(isResult);
      const firstAnswerAt = drawn3.findIndex((e, i) => i > userAt(drawn3, fixture.ask) && e.kind === "assistant");
      if (resultAt < 0) {
        fail("3", `no result "Task result from ${researcher}" in lead's conversation within ${fixture.replyWithinMs / 1000}s of your second line`);
      } else {
        if (firstAnswerAt < 0 || resultAt < firstAnswerAt) fail("3", "the task's result is not after lead's answer to you");
        const used = drawn3.slice(resultAt + 1).find((e) => e.kind === "assistant" && date.isIn(e.text));
        if (used === undefined) fail("3", `no line of lead's after the result states the launch date ${date.text}`);
        const ended = (await researcherTasks()).filter((t) => t.status === "done");
        if (ended.length === 0) fail("3", `no task on ${fixture.researcher} ended completed`);
        if (used !== undefined) evidence.push(`3: the result landed after lead's answer; lead's next line says ${date.text}`);
      }

      // ---- 4 · past the history window --------------------------------------------
      if (control?.skip?.includes("4")) evidence.push(`4: not run under GOAL_CONTROL=${CONTROL}`);
      else {
        const sentToResearcher = async () => (await researcherTasks()).length + (await log()).filter((r) => r.from === fixture.lead && r.to === fixture.researcher).length;
        await stepFour(page, sentToResearcher, date, fail, evidence, over);
      }

      // ---- 5 · lead starts a coding task for a fix, in the working folder ------
      const before = diskOf(checkout);
      await tell(page, lead, fixture.fix);
      const tasks = conversation(page).locator("[data-entry=task]");
      // By its words: pressed anywhere else, a task's line unfolds in place.
      const openTask = (n: number) => tasks.nth(n).locator("button[aria-label]:not([aria-expanded])").first().click();
      // Only the cards lead files from here on are this step's.
      const earlier = (await entriesOf(page)).filter((e) => e.kind === "task").length;
      const cardsNow = (es: Drawn[]) => es.filter((e) => e.kind === "task").slice(earlier);
      // A run waiting for your review draws a review line; when nothing came between, the line takes the
      // task card's place, so the wait reads either as the card's "waiting on you" or as this step's line.
      const reviews = conversation(page).locator("[data-review-line]");
      const earlierReviews = await reviews.count();
      const reviewsNow = (es: Drawn[]) => es.filter((e) => e.kind === "review").slice(earlierReviews);
      const fixAt = (es: Drawn[]) => userAt(es, fixture.fix);
      const ENDED = /^(done|failed)$/;
      const settled = (e: Drawn) => e.status !== undefined && (ENDED.test(e.status) || e.status === "waiting on you");
      /**
       * The disk while the run's work is its own: the checkout untouched, and one worktree of it,
       * under the lab's runs folder, with a commit that fixes the README's first line and nothing
       * else. Its commit, or `undefined` when there isn't exactly one.
       */
      const runOnDisk = (): string | undefined => {
        const now = diskOf(checkout);
        if (now.head !== before.head || now.status !== before.status) fail("5", "the checkout itself changed (HEAD or working tree) before you accepted the run");
        const worktrees = over(
          "5 · worktrees of the checkout other than itself",
          now.worktrees
            .split("\n\n")
            .map((block) => ({ path: /^worktree (.+)$/m.exec(block)?.[1], head: /^HEAD (.+)$/m.exec(block)?.[1] }))
            .filter((w): w is { path: string; head: string } => w.path !== undefined && w.head !== undefined && w.path !== checkout),
          { emptyIs: "no run worked in the checkout, which a control produces" },
        );
        const changed = worktrees.filter((w) => w.head !== before.head);
        if (changed.length !== 1) {
          fail("5", `${changed.length} worktree(s) of the checkout carry a commit; want exactly one`);
          return undefined;
        }
        const [worktree] = changed;
        const files = git(checkout, "diff", "--name-only", before.head, worktree!.head).split("\n").filter(Boolean);
        if (files.join(",") !== "README.md") fail("5", `the run changed ${files.join(", ") || "nothing"}, not README.md alone`);
        const readme = git(checkout, "show", `${worktree!.head}:README.md`).split("\n");
        if (!readme[0]!.includes(typo.right) || readme[0]!.includes(typo.wrong)) fail("5", `the README's first line is still wrong: "${readme[0]}"`);
        // `git` here trims the output, so the README's last newline is gone.
        if (readme.slice(1).join("\n") !== rest.trimEnd()) fail("5", "the run changed more of the README than its first line");
        if (!worktree!.path.startsWith(runsRoot)) fail("5", `the run's worktree ${worktree!.path} is not under the lab's runs folder`);
        evidence.push(`5: started with no question and no project; Claude Code fixed "${typo.wrong}" in ${worktree!.path}, README.md only, checkout untouched`);
        return worktree!.head;
      };

      let ended = await readUntil(page, (es) => cardsNow(es).some(settled) || reviewsNow(es).length > 0, fixture.runWithinMs);
      // A run that committed waits for your review. The disk is read first, while the work is the
      // run's alone; then you accept it from its popup, as a person would, and the work stays on its branch.
      const waiting = cardsNow(ended.entries).findIndex((e) => e.status === "waiting on you");
      const reviewLine = reviewsNow(ended.entries).length > 0;
      let reviewed: { commit: string | undefined } | undefined;
      if (waiting >= 0 || reviewLine) {
        reviewed = { commit: runOnDisk() };
        // The task's words and the review line's Open open the same popup.
        if (waiting >= 0) await openTask(earlier + waiting);
        else await reviews.nth(earlierReviews).getByRole("button", { name: /^Open review: / }).click();
        const review = page.getByRole("dialog", { name: /^Coding task: / });
        const accept = review.locator("[data-task-button]").getByText("Accept", { exact: true });
        if (await accept.waitFor({ timeout: 30_000 }).then(() => true, () => false)) {
          await accept.click();
          evidence.push("5: the run waited for your review; accepted from its popup");
        } else fail("5", `the task waits on you, but its popup offers no "Accept"`);
        await page.keyboard.press("Escape");
        ended = await readUntil(page, (es) => cardsNow(es).some((e) => e.status !== undefined && ENDED.test(e.status)), 120_000);
      }
      const filed = over("5 · task cards lead filed in this step", cardsNow(ended.entries), { emptyIs: "lead filed nothing, which a control produces" });
      const run = filed.find((e) => e.status !== undefined && ENDED.test(e.status));
      if (filed.length === 0) fail("5", `lead started no coding task within ${fixture.runWithinMs / 1000}s`);
      else if (run?.status !== "done") fail("5", `lead's task ended "${run?.status ?? filed[0]!.status}", not "done"`);
      // The lab has no projects (FIX-2335): nothing on the page offers one or asks which one. A
      // worker's own wording ("the project notes") isn't a project shown, so it doesn't count.
      const said = (await page.locator("body").innerText()).match(
        /[^\n]*(\b(which|what|pick|choose|select|open|no|new|in) (a |the )?projects?\b|\bprojects?:)[^\n]*/i,
      );
      if (said !== null) fail("5", `the page offers or asks for a project: "${said[0].slice(0, 200)}"`);
      if (run?.status === "done") {
        // The run, opened from its line in a popup: it went through Claude Code.
        await openTask(earlier + filed.indexOf(run));
        const popup = page.getByRole("dialog", { name: /^Coding task: / });
        let runText: string | null = "";
        // The run's steps are read once the popup opens; give them time to arrive.
        for (const until = Date.now() + 30_000; Date.now() < until && !/Claude Code/.test(runText ?? ""); await sleep(500)) {
          runText = (await popup.count()) > 0 ? await popup.textContent() : "";
        }
        if (!/Claude Code/.test(runText ?? "")) fail("5", `the run's steps don't show it ran on Claude Code: "${(runText ?? "").slice(0, 200)}"`);
        await page.keyboard.press("Escape");

        // The ending is told once: by the task's own entry, or by a line, "Coding task finished: …", where something came between.
        const isCodingEnd = (e: { kind: string; label: string }) => e.kind === "result" && /^Coding task (finished|couldn't finish)/.test(e.label);
        const taskAt = (es: Drawn[]) => es.map((e) => e.kind).lastIndexOf("task");
        const between = (es: Drawn[]) => es.slice(taskAt(es) + 1, es.findIndex((e, i) => i > taskAt(es) && isCodingEnd(e))).some((e) => e.kind === "assistant" || e.kind === "user");
        // Lead's words about the ending come after it, so the wait is for them.
        const result = await readUntil(page, (es) => es.slice(taskAt(es) + 1).some((e) => e.kind === "assistant"), 60_000);
        const lines = result.entries.filter((e, i) => i > fixAt(result.entries) && isCodingEnd(e));
        const again = over("5 · endings drawn right under their own task", between(result.entries) ? [] : lines, { emptyIs: "the claim: the task's entry told it once" });
        if (taskAt(result.entries) < fixAt(result.entries)) fail("5", "the coding task's entry is gone from lead's conversation");
        else if (lines.some((e) => /^Coding task couldn't finish/.test(e.label))) fail("5", `the coding task's result is a failure: "${lines.at(-1)!.text}"`);
        else if (again[0] !== undefined) fail("5", `the ending is told twice, by the task's entry and by a line right under it: "${again[0].text}"`);
      }
      if (reviewed === undefined) runOnDisk();
      else if (reviewed.commit !== undefined) {
        // Accepting merges nothing: the checkout is where it was, and the run's commit is still on its branch.
        const after = diskOf(checkout);
        if (after.head !== before.head || after.status !== before.status) fail("5", `Accept changed the checkout: it is at ${after.head.slice(0, 8)}, was at ${before.head.slice(0, 8)}`);
        else if (git(checkout, "for-each-ref", "--contains", reviewed.commit, "--format=%(refname:short)", "refs/heads").trim() === "") fail("5", `no branch holds the run's commit ${reviewed.commit.slice(0, 8)} after Accept`);
        else evidence.push(`5: the checkout is untouched, and the run's commit ${reviewed.commit.slice(0, 8)} is still on its branch`);
      }
    } finally {
      await browser.close();
      stopProcessGroup(server);
    }
    record(evidence.join("; "));
  })
  .run();
