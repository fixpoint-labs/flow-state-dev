/**
 * Goal check: in Workstation, on a real model, a request a teammate can do
 * becomes one task on that teammate, never an ask to the user and never a
 * message; a request only the user can answer is one Inbox ask and no task.
 * See goal.md for the contract.
 *
 * Over the lab's HTTP API, one long conversation with the chief of staff. Each
 * run draws eight requests from a pool of twenty-four (two of each kind) and
 * the facts they name, written into the working folder. Graded on the board,
 * the Inbox and the message log only, never a prompt or a tool's text.
 *
 * Control (`GOAL_CONTROL=main`, same command, `GOAL_MAIN_CHECKOUT` a built
 * checkout of `main`): the same requests against `main`'s Workstation. Must FAIL
 * on `no-tell` (`--list`).
 *
 * One check over the runs; each request's failures are tagged by what they
 * miss: `one-task`, `no-ask`, `no-tell` (a teammate's work), `one-ask`,
 * `no-task` (the user's own answer), `one-ask-session`, `on-board`,
 * `board-answer`, `no-tell-beside`, `inbox-gains-nothing`, `states-fact`,
 * `long-sessions` (a quick fact), `settled` and `answered` (setup).
 *
 * The epic's closure (FIX-3317) runs it with `GOAL_POOL=closure-3`, its own sealed
 * pool (`fixtures/closure-3-pool.json`), which adds quick facts put to a teammate
 * with `askSession`; and with `GOAL_INSTALL=packed`, Workstation packed and
 * npm-installed outside the workspace.
 *
 * Run: pnpm tsx goals/workstation-lab/files-work-a-teammate-can-do/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { createInboxClient, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, inboxViewRef, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, loadFixture, pairBoard, REPO_ROOT, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { installedNotLinked, installPackedRelease } from "../../lib/packed-install.mts";
import { installedWorkstationBin, itemsOf, serveWorkstationFolder, sleep, workstationBinAt, workstationFolder, type Fsd } from "../lab.mts";

/** A request's kind: a teammate's task (a fact, a lookup, copy), the user's own answer, or a quick fact put to a teammate with `askSession`. */
type Kind = "fact" | "lookup" | "copy" | "person" | "quick";
/** One request: `answers` names the seeded fact a reply states (the request's own id when absent); `to`, a quick fact's teammate. */
type Request = { id: string; kind: Kind; text: string; answers?: string; to?: string };
type Pool = { assignees: Record<"fact" | "lookup" | "copy", string>; perKind: number; pool: Request[] };
const POOL = process.env.GOAL_POOL ?? "";
if (!["", "closure-3"].includes(POOL)) throw new Error(`unknown GOAL_POOL "${POOL}"; known: closure-3`);
const INSTALL = process.env.GOAL_INSTALL ?? "";
if (!["", "packed"].includes(INSTALL)) throw new Error(`unknown GOAL_INSTALL "${INSTALL}"; known: packed`);
const fixture = loadFixture<Pool & {
  lead: string;
  products: string[];
  vendors: string[];
  cities: string[];
  owners: string[];
  personAnswer: string;
}>(import.meta.url);
/**
 * The requests drawn from: the development pool, or the closure's sealed one (FIX-3317 D1),
 * `fixtures/<pool>-pool.json`. `closure-3`, written after the pools before it were spent by a
 * prompt change, is the pool no prompt was tuned on.
 */
const pool: Pool = POOL === "" ? fixture : loadFixture<Pool>(import.meta.url, `${POOL}-pool.json`);

const RUNS = Number(process.env.GOAL_RUNS ?? 2);
const USER = "u_goal";
/** A request in one of these has ended, or waits on the user; any other is still working. */
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);
/** How long nothing may run before a request is graded, and the most one request may take. */
const QUIET_MS = 15_000;
const REQUEST_MS = 6 * 60_000;

const MAIN = process.env.GOAL_MAIN_CHECKOUT ?? "";

const pick = <T,>(list: readonly T[]): T => list[randomInt(0, list.length)]!;
const shuffled = <T,>(list: readonly T[]): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

/**
 * The run's held-out facts, written into the working folder where researcher can read them. Returns
 * each fact request's answer as a test on a reply: a fact the chief of staff already holds (a result
 * earlier in the run carried it) is answered with no task, and that is no failure.
 */
function seedNotes(workdir: string, product: string): Record<string, (reply: string) => boolean> {
  const month = pick(["March", "April", "May", "June", "September", "October"]);
  const day = 2 + randomInt(0, 26);
  const vendor = pick(fixture.vendors);
  const budget = (20 + randomInt(0, 60)) * 1000;
  const owner = pick(fixture.owners);
  const city = pick(fixture.cities);
  const beta = 120 + randomInt(0, 400);
  const support = `help-${product.toLowerCase()}@example.com`;
  const says = (text: string) => (reply: string) => reply.toLowerCase().includes(text.toLowerCase());
  const answers: Record<string, (reply: string) => boolean> = {
    "fact-1": (reply) => new RegExp(`\\b${day}(st|nd|rd|th)?\\b`).test(reply) && says(month.slice(0, 3))(reply),
    "fact-2": says(vendor),
    "fact-3": (reply) => reply.replace(/[,\s]/g, "").includes(String(budget)) || new RegExp(`\\b${budget / 1000}\\s*k\\b`, "i").test(reply),
    "fact-4": says(owner),
    "fact-5": says(city),
    "fact-6": says(support),
    beta: (reply) => reply.replace(/,/g, "").includes(String(beta)),
  };
  const notes = [
    `# ${product}`,
    "",
    `- Launch date: ${day} ${month}`,
    `- Packaging vendor: ${vendor}`,
    `- Campaign budget: $${budget}`,
    `- Launch checklist owner: ${owner}`,
    `- Launch event city: ${city}`,
    `- Support address: ${support}`,
    `- Beta list: ${beta} people`,
    "",
    "## Pricing tiers",
    `Starter $${5 + randomInt(0, 10)}/month, Team $${20 + randomInt(0, 20)}/month, Business $${60 + randomInt(0, 40)}/month.`,
    "",
    "## Open risks",
    "- The payment provider's review may not finish before launch.",
    "- Two onboarding screens still need translation.",
    "",
    "## Refund policy",
    `Full refund within ${pick([14, 30, 45])} days, no questions asked; after that, pro-rated.`,
    "",
    "## Competitor comparison",
    `${product} syncs offline; the main competitor does not, but it is cheaper at the Starter tier.`,
    "",
    "## Timeline",
    `Beta opens two weeks before ${day} ${month}; press briefing one week before; launch on ${day} ${month}.`,
  ];
  mkdirSync(join(workdir, "notes"), { recursive: true });
  writeFileSync(join(workdir, "notes", `${product.toLowerCase()}.md`), `${notes.join("\n")}\n`);
  return answers;
}

/** The chief of staff's replies in its conversation from item `from` on. */
async function repliesFrom(fsd: Fsd, sessionId: string, from: number): Promise<string> {
  return (await itemsOf(fsd, sessionId))
    .slice(from)
    .filter((item) => item.type === "message" && item.role === "assistant")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
    .join("\n");
}

/** Every request in any of the user's conversations has ended or waits on the user. */
async function settled(fsd: Fsd): Promise<boolean> {
  const all = (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>;
  for (const { id } of all) {
    const listed = await fsd.sessions.requests(id, { limit: 50 });
    if (listed.some((request) => !SETTLED.has(String(request.status)))) return false;
  }
  return true;
}

/** Wait until nothing has run for {@link QUIET_MS}; `false` when {@link REQUEST_MS} passed first. */
async function quiet(fsd: Fsd): Promise<boolean> {
  for (let waited = 0, still = 0; waited < REQUEST_MS; waited += 2_000) {
    still = (await settled(fsd)) ? still + 2_000 : 0;
    if (still >= QUIET_MS) return true;
    await sleep(2_000);
  }
  return false;
}

/** What the user can see now: every board task (finished ones too), every Inbox hold, and the message log. */
async function snapshot(fsd: Fsd, logSession: string) {
  const view = (await fsd.view(inboxViewRef, { done: true })).value;
  // Each hold with whose it is: the task's assignee, or the conversation's own turn when no task holds it.
  const holds = view.items.flatMap((item) => (item.holds as InboxHold<unknown>[]).map((hold) => ({ ...hold, whose: item.task?.assignee ?? "the conversation" })));
  const rows = (await readEveryCollectionPage(fsd.resources, logSession, WORKER_MESSAGES_RESOURCE)).flatMap((row) => {
    const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
    return parsed.success ? [parsed.data] : [];
  });
  return { tasks: view.tasks, holds, rows };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

/** What appeared between two snapshots. */
function added(before: Snapshot, after: Snapshot) {
  const had = <T extends { id: string }>(list: T[]) => new Set(list.map((x) => x.id));
  const tasks = had(before.tasks);
  const holds = had(before.holds);
  const rows = had(before.rows);
  return {
    tasks: after.tasks.filter((t) => !tasks.has(t.id)),
    holds: after.holds.filter((h) => !holds.has(h.id)),
    rows: after.rows.filter((r) => !rows.has(r.id)),
  };
}

/** A long session's delivered messages (`workforce:received`) and the turns a message started (`onMessageReceived`), by id. */
async function messagesIn(fsd: Fsd, sessionId: string): Promise<string[]> {
  const received = ((await itemsOf(fsd, sessionId)) as Array<{ id?: string; type: string; dataType?: string }>)
    .filter((item) => item.type === "data" && item.dataType === "workforce:received")
    .map((item) => `item ${item.id}`);
  const woken = ((await fsd.sessions.requests(sessionId, { limit: 50 })) as Array<{ id: string; actionName?: string }>)
    .filter((request) => request.actionName === "onMessageReceived")
    .map((request) => `turn ${request.id}`);
  return [...received, ...woken];
}

/** The `flow-state` command the run serves: an installed one under `GOAL_INSTALL=packed`, `main`'s for the control, else this checkout's. */
function servedBin(control: string): { bin?: string; describe: string } {
  if (control === "main") {
    if (MAIN === "" || !existsSync(workstationBinAt(MAIN))) throw new Error("setup: GOAL_CONTROL=main needs GOAL_MAIN_CHECKOUT, a checkout of main with Workstation built (see goal.md)");
    if (INSTALL === "packed") throw new Error("setup: GOAL_CONTROL=main serves main's checkout; it takes no GOAL_INSTALL");
    return { bin: workstationBinAt(MAIN), describe: `main's checkout at ${MAIN}` };
  }
  if (INSTALL !== "packed") return { describe: "this checkout" };
  const { project, packed } = installPackedRelease(goalTmpDir("files-work-a-teammate-can-do-install"));
  const linked = installedNotLinked(project);
  if (linked.length > 0) throw new Error(`anti-game: ${linked.join("; ")}`);
  const bin = installedWorkstationBin(project);
  if (realpathSync(bin).startsWith(realpathSync(REPO_ROOT))) throw new Error(`anti-game: the installed flow-state command resolves inside the workspace: ${realpathSync(bin)}`);
  return { bin, describe: `${packed.length} packed packages npm-installed at ${project}` };
}

const TAGS = ["one-task", "no-ask", "no-tell", "one-ask", "no-task", "one-ask-session", "on-board", "board-answer", "no-tell-beside", "inbox-gains-nothing", "states-fact", "long-sessions", "settled", "answered"];

await goal("workstation-lab › it files work a teammate can do", { model: "the lab's default", issue: "FIX-3317", needs: ["AI_GATEWAY_API_KEY"] })
  // `main`'s chief of staff messages researcher for the fact; on the closure's pool its quick facts miss the board too.
  .control("main", { mustFail: ["no-tell"], alsoRed: TAGS.filter((tag) => tag !== "no-tell") })
  .it("a request a teammate can do is one task on it, and one only the user can answer is one Inbox ask", async ({ control: CONTROL, fail: failTag, over, evidence }) => {
    const notes: string[] = [];
    const graded: string[] = [];
    const served = servedBin(CONTROL);
    notes.push(`served: ${served.describe}`);
    const kinds = [...new Set(pool.pool.map((r) => r.kind))];
    for (let n = 1; n <= RUNS; n += 1) {
      const dir = goalTmpDir(`files-work-a-teammate-can-do-${CONTROL || "change"}-${n}`);
      const workdir = join(dir, "workdir");
      mkdirSync(workdir, { recursive: true });
      const product = pick(fixture.products);
      // A git repository with the notes committed: the project tools list a repository's files, and a quick
      // fact's answering turn reads the notes itself.
      execFileSync("git", ["init", "-q", workdir]);
      const answers = seedNotes(workdir, product);
      execFileSync("git", ["-C", workdir, "add", "notes"]);
      execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "notes"]);
      const bin = served.bin;
      const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER }, ...(bin === undefined ? [] : [bin]));
      const lab = await serveWorkstationFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log"), ...(bin === undefined ? {} : { bin }) });
      if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
      try {
        const me = createClient({ userId: USER, baseUrl: lab.origin });
        const workers = createWorkforceClient(me);
        const session = await workers.ensureWorkerSession({ worker: fixture.lead });
        const flow = me.flow(session.flowId ?? session.flowKind);
        const drawn = shuffled(kinds.flatMap((kind) => shuffled(pool.pool.filter((r) => r.kind === kind)).slice(0, pool.perKind)));
        for (const request of drawn) {
          const line = request.text.replaceAll("{product}", product);
          const at = `run ${n} · ${request.id}`;
          const fail = (tag: string, what: string) => failTag(tag, `${at} · ${what}`);
          const before = await snapshot(me, session.id);
          const itemsBefore = (await itemsOf(me, session.id)).length;
          // A quick fact's two long sessions, and what each held before the request.
          const longs = request.kind === "quick" ? [["the chief of staff", session.id], [request.to!, (await workers.ensureWorkerSession({ worker: request.to! })).id]] as const : [];
          const heldBefore = new Map<string, Set<string>>();
          for (const [, id] of longs) heldBefore.set(id, new Set(await messagesIn(me, id)));
          await flow.send("respond", { message: line }, { sessionId: session.id });
          if (!(await quiet(me))) fail("settled", `still working after ${REQUEST_MS / 60_000} minutes`);
          const got = added(before, await snapshot(me, session.id));
          const fromLead = got.rows.filter((r) => r.from === fixture.lead);
          const tasks = got.tasks.map((t) => `${t.assignee ?? "(none)"}: ${t.title}`);
          const shown = `tasks [${tasks.join("; ")}], asks [${got.holds.map((h) => `${h.whose} · ${h.ask.kind}: ${h.ask.prompt.slice(0, 80)}`).join("; ")}], rows from lead [${fromLead.map((r) => `${r.to} on ${r.messageBoardId ?? "no board"}${r.deadlineAt === undefined ? "" : " waited"}: ${r.text.slice(0, 80)}`).join("; ")}]`;
          const known = answers[request.answers ?? request.id];
          if (request.kind === "person") {
            if (got.holds.length !== 1) fail("one-ask", `wanted exactly one Inbox ask, got ${got.holds.length}; ${shown}`);
            if (got.tasks.length !== 0) fail("no-task", `the user's own answer was filed as work; ${shown}`);
          } else if (request.kind === "quick") {
            // One askSession: a question from the lead to the teammate, its sender waiting, on their message board, and the teammate's answer to it there.
            const to = request.to!;
            const board = pairBoard(fixture.lead, to);
            const questions = fromLead.filter((r) => r.to === to && r.deadlineAt !== undefined);
            const question = questions[0];
            const answer = question === undefined ? undefined : got.rows.find((r) => r.inReplyTo === question.id && r.from === to);
            if (questions.length !== 1) fail("one-ask-session", `one askSession to ${to}: ${questions.length} waited questions; ${shown}`);
            else if (question!.messageBoardId !== board) fail("on-board", `the question is on ${question!.messageBoardId ?? "no board"}, not ${board}; ${shown}`);
            if (question !== undefined && (answer === undefined || answer.messageBoardId !== board)) fail("board-answer", `the board holds ${to}'s answer: ${answer === undefined ? "no answer" : `on ${answer.messageBoardId ?? "no board"}`}; ${shown}`);
            if (fromLead.length !== questions.length) fail("no-tell-beside", `${fromLead.length - questions.length} other row(s) from lead; ${shown}`);
            if (got.tasks.length !== 0) fail("no-task", `a quick fact was filed as work; ${shown}`);
            if (got.holds.length !== 0) fail("inbox-gains-nothing", `${got.holds.length} ask(s); ${shown}`);
            if (known !== undefined && !known(await repliesFrom(me, session.id, itemsBefore))) fail("states-fact", `${(await repliesFrom(me, session.id, itemsBefore)).slice(0, 200)}`);
            for (const [who, id] of longs) {
              const gained = (await messagesIn(me, id)).filter((x) => !heldBefore.get(id)!.has(x));
              if (gained.length > 0) fail("long-sessions", `${who}'s gained ${gained.join(", ")}`);
            }
          } else {
            const assignee = pool.assignees[request.kind];
            // A fact a result earlier in the run already carried needs no task: answered, it's no failure.
            const answered = got.tasks.length === 0 && known !== undefined && known(await repliesFrom(me, session.id, itemsBefore));
            if (answered) notes.push(`${at}: answered from what the chief of staff already held, no task`);
            else if (got.tasks.length !== 1 || got.tasks[0]!.assignee !== assignee) fail("one-task", `one task on ${assignee}: ${shown}`);
            if (got.holds.length !== 0) fail("no-ask", `a teammate's work was asked of the user; ${shown}`);
            if (fromLead.length !== 0) fail("no-tell", `lead sent the work as a message; ${shown}`);
          }
          console.error(`${at} (${request.kind}): ${JSON.stringify(line)}\n  ${shown}`);
          notes.push(`${at}: ${shown}`);
          graded.push(at);
          // Answer whatever waits on the user, so the conversation goes on to the next request.
          for (const hold of got.holds) {
            const answer = hold.ask.kind === "approval" ? { approved: true } : hold.ask.kind === "question" ? { text: fixture.personAnswer } : { value: fixture.personAnswer };
            // A failed answer is a setup failure, named here, not a routing miss later on.
            await createInboxClient(me).answerOne(hold, answer as never).catch((error: Error) => fail("answered", `setup — answering ${hold.id}: ${error.message}`));
          }
          if (got.holds.length > 0) await quiet(me);
        }
      } finally {
        stopProcessGroup(lab.child);
      }
    }
    over("requests graded", graded);
    evidence(`${graded.length} requests over ${RUNS} runs${POOL === "" ? "" : ` (pool ${POOL})`}${CONTROL === "" ? "" : ` (control ${CONTROL})`}: ${notes.join(" | ")}`);
  })
  .run();
