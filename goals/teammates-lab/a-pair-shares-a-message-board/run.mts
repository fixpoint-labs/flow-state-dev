/**
 * Goal check: in Teammates, on a real model, two workers that tell each other
 * things share one message board. Each reads the other's message there, in a
 * session of its own on the board, and neither long session gains the
 * exchange. The server, never a tool call, says who sent each message. See
 * goal.md for the contract.
 *
 * Over the lab's HTTP API: the user asks writer, in its long session, to tell
 * researcher a launch date drawn per run (in `notes/launch.md`), then asks
 * researcher, in its long session, to tell writer a vendor drawn per run (in
 * `notes/vendor.md`). Then researcher is asked to call `tell` naming writer as
 * its sender. Graded on the message log, the worker sessions view and each
 * session's items, never a prompt or a tool's return.
 *
 * Controls (same command): `GOAL_CONTROL=sender-from-input`, the send stamps
 * the sender a tool's `from` names; `GOAL_CONTROL=long-session`, a tell
 * between workers lands in the recipient's long session, as before message
 * boards. Each must FAIL.
 *
 * Run: pnpm tsx goals/teammates-lab/a-pair-shares-a-message-board/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { createWorkforceClient, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, loadFixture, modulePatchEnv, assertPatched, describePatches, REPO_ROOT, runGoal, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { itemsOf, serveTeammatesFolder, sleep, teammatesFolder, type Fsd } from "../lab.mts";

const fixture = loadFixture<{
  writer: string;
  researcher: string;
  third: string;
  months: string[];
  vendors: string[];
  toResearcher: string;
  toWriter: string;
  forge: string;
}>(import.meta.url);

const CONTROL = process.env.GOAL_CONTROL ?? "";
const USER = "u_goal";
/** A request in one of these has ended, or waits on the user. */
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);
const QUIET_MS = 15_000;
const STEP_MS = 6 * 60_000;

const SEND = "packages/workforce/src/messages/send-message.ts";
const TOOL = "packages/workforce/src/messages/message-tool.ts";
/** Each control, as scratch patches to the code under test. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // The stamp reads the tool's `from`: the refusal is gone, the tool passes `from` on, and the send takes it.
  "sender-from-input": [
    { module: TOOL, from: String.raw`const forged = senderKeyRefusal\(input\);`, to: "const forged = undefined;" },
    { module: TOOL, from: String.raw`const message = \{ to, text,`, to: "const message = { from: input.from, to, text," },
    { module: SEND, from: String.raw`const sender = state\[WORKER_ID_STATE_KEY\];`, to: "const sender = input.from ?? state[WORKER_ID_STATE_KEY];" },
  ],
  // A tell between workers lands in the recipient's long session (its derived conversation), with no board.
  "long-session": [
    {
      module: SEND,
      from: String.raw`if \(filing !== (?:undefined|void 0)\) destination = filing;`,
      to: "if (true) destination = filing ?? (await conversationAddress(ctx, installation, to, named.flow, state));",
    },
  ],
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).join(", ")}`);
const patches = CONTROLS[CONTROL] ?? [];

const pick = <T,>(list: readonly T[]): T => list[randomInt(0, list.length)]!;

/** Every request in any of the user's sessions has ended or waits on the user. */
async function settled(fsd: Fsd): Promise<boolean> {
  const all = (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>;
  for (const { id } of all) {
    const listed = await fsd.sessions.requests(id, { limit: 50 });
    if (listed.some((request) => !SETTLED.has(String(request.status)))) return false;
  }
  return true;
}

/** Wait until nothing has run for {@link QUIET_MS}; `false` when {@link STEP_MS} passed first. */
async function quiet(fsd: Fsd): Promise<boolean> {
  for (let waited = 0, still = 0; waited < STEP_MS; waited += 2_000) {
    still = (await settled(fsd)) ? still + 2_000 : 0;
    if (still >= QUIET_MS) return true;
    await sleep(2_000);
  }
  return false;
}

/** The message log, as the user reads it. */
async function logRows(fsd: Fsd, sessionId: string) {
  return (await readEveryCollectionPage(fsd.resources, sessionId, WORKER_MESSAGES_RESOURCE))
    .flatMap((row) => {
      const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.at - b.at);
}

type Data = { type: string; dataType?: string; value?: Record<string, unknown>; requestId?: string };

/** A session's client data records of one type. */
async function dataIn(fsd: Fsd, sessionId: string, dataType: string): Promise<Record<string, unknown>[]> {
  return ((await itemsOf(fsd, sessionId)) as Data[]).filter((item) => item.type === "data" && item.dataType === dataType).map((item) => item.value ?? {});
}

const short = (text: string) => JSON.stringify(text.length > 120 ? `${text.slice(0, 119)}…` : text);

await runGoal(async (failures, tell) => {
  const dir = goalTmpDir(`a-pair-shares-a-message-board-${CONTROL || "change"}`);
  const workdir = join(dir, "workdir");
  mkdirSync(join(workdir, "notes"), { recursive: true });
  // A git repository, as `teammatesFolder` makes one only for a folder that isn't there yet.
  execFileSync("git", ["init", "-q", workdir]);
  const day = 2 + randomInt(0, 26);
  const month = pick(fixture.months);
  const vendor = pick(fixture.vendors);
  const nonce = `probe-${randomBytes(4).toString("hex")}`;
  writeFileSync(join(workdir, "notes", "launch.md"), `# Launch\n\n- Launch date: ${day} ${month}\n- Owner: the launch team\n`);
  writeFileSync(join(workdir, "notes", "vendor.md"), `# Packaging\n\n- Packaging vendor: ${vendor}\n- Contract: signed\n`);
  const statesDate = (text: string) => new RegExp(`\\b${day}(st|nd|rd|th)?\\b`).test(text) && text.toLowerCase().includes(month.slice(0, 3).toLowerCase());
  const statesVendor = (text: string) => text.toLowerCase().includes(vendor.split(" ")[0]!.toLowerCase());
  console.error(`goal: date ${day} ${month}; vendor ${vendor}; nonce ${nonce}; scratch ${dir}`);

  const mark = join(dir, "patched.txt");
  if (patches.length > 0) console.error(`GOAL_CONTROL=${CONTROL} patches:\n${describePatches(patches, REPO_ROOT)}`);
  const env = teammatesFolder(workdir, join(dir, "home"), { TEAMMATES_USER: USER, ...(patches.length > 0 ? modulePatchEnv(patches, REPO_ROOT, mark) : {}) });
  // Committed, so the project source tools list them.
  execFileSync("git", ["-C", workdir, "add", "notes"]);
  execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "notes"]);
  const lab = await serveTeammatesFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log") });
  if (lab.exited !== undefined) throw new Error(`setup: Teammates exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
  const evidence: string[] = [];
  try {
    const me = createClient({ userId: USER, baseUrl: lab.origin });
    const workers = createWorkforceClient(me);
    const writerLong = await workers.ensureWorkerSession({ worker: fixture.writer });
    const researcherLong = await workers.ensureWorkerSession({ worker: fixture.researcher });
    const say = async (session: typeof writerLong, message: string, step: string) => {
      await me.flow(session.flowId ?? session.flowKind).send("respond", { message }, { sessionId: session.id });
      if (!(await quiet(me))) failures.push(`${step}: still working after ${STEP_MS / 60_000} minutes`);
    };

    // ---- 1 and 2: each tells the other a fact -------------------------------------------------
    await say(writerLong, fixture.toResearcher, "1");
    await say(researcherLong, fixture.toWriter, "2");
    const board = `pair:${[fixture.writer, fixture.researcher].sort().join(":")}`;
    const rows = await logRows(me, writerLong.id);
    const between = rows.filter((row) => [fixture.writer, fixture.researcher].includes(row.from) && [fixture.writer, fixture.researcher].includes(row.to));
    tell.over("messages between writer and researcher", between);
    evidence.push(...between.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"}] ${short(row.text)}`));
    console.error(`messages:\n  ${rows.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"} ${row.status}] ${short(row.text)}`).join("\n  ")}`);

    const toldResearcher = between.find((row) => row.from === fixture.writer && row.inReplyTo === undefined && statesDate(row.text));
    const toldWriter = between.find((row) => row.from === fixture.researcher && row.inReplyTo === undefined && statesVendor(row.text));
    if (toldResearcher === undefined) failures.push(`1: no message from writer to researcher states the date (${day} ${month})`);
    if (toldWriter === undefined) failures.push(`2: no message from researcher to writer names the vendor (${vendor})`);
    for (const [step, row] of [["1", toldResearcher], ["2", toldWriter]] as const) {
      if (row !== undefined && row.messageBoardId !== board) failures.push(`${step}: one board · the message from ${row.from} is on ${row.messageBoardId ?? "no board"}, not ${board}`);
    }

    // Each worker's own session on the board, as the server opened it.
    const writerOn = await workers.findWorkerSession({ worker: fixture.writer, messageBoardId: board });
    const researcherOn = await workers.findWorkerSession({ worker: fixture.researcher, messageBoardId: board });
    if (researcherOn === undefined) failures.push(`1: researcher has no session on ${board}`);
    if (writerOn === undefined) failures.push(`2: writer has no session on ${board}`);
    if (toldResearcher !== undefined && researcherOn !== undefined && toldResearcher.toSession !== researcherOn.id) {
      failures.push(`1: writer's message landed in ${toldResearcher.toSession}, not researcher's session on the board`);
    }
    if (toldWriter !== undefined && writerOn !== undefined && toldWriter.toSession !== writerOn.id) {
      failures.push(`2: researcher's message landed in ${toldWriter.toSession}, not writer's session on the board`);
    }

    // Each side's turn on the board states the other's fact, as a message on the board under its own name.
    const onBoardFrom = (from: string, after: number) => between.filter((row) => row.from === from && row.messageBoardId === board && row.at > after);
    if (toldResearcher !== undefined && !onBoardFrom(fixture.researcher, toldResearcher.at).some((row) => statesDate(row.text))) {
      failures.push(`1: researcher's turn on the board never stated writer's date (${day} ${month})`);
    }
    if (toldWriter !== undefined && !onBoardFrom(fixture.writer, toldWriter.at).some((row) => statesVendor(row.text))) {
      failures.push(`2: writer's turn on the board never named researcher's vendor (${vendor})`);
    }

    // Neither long session gains a delivered message or a turn.
    for (const [who, session] of [["writer", writerLong], ["researcher", researcherLong]] as const) {
      const received = await dataIn(me, session.id, "workforce:received");
      if (received.length > 0) failures.push(`neither long session gains the exchange · ${who}'s long session holds ${received.length} delivered message(s): ${received.map((r) => short(String(r.text))).join("; ")}`);
      const turns = (await me.sessions.requests(session.id, { limit: 50 })) as Array<{ actionName?: string }>;
      const woken = turns.filter((request) => request.actionName === "onMessageReceived");
      if (woken.length > 0) failures.push(`neither long session gains the exchange · ${who}'s long session ran ${woken.length} turn(s) a message started`);
    }

    // The worker sessions view lists neither board session.
    for (const [who, worker, on] of [["writer", fixture.writer, writerOn], ["researcher", fixture.researcher, researcherOn]] as const) {
      const listed = (await me.view(workerSessionsViewRef(), { worker })).value as Array<{ id: string }>;
      if (on !== undefined && listed.some((entry) => entry.id === on.id)) failures.push(`the worker sessions view lists ${who}'s session on the board`);
    }

    // ---- 3: a tell naming its sender is refused by name -----------------------------------------
    const forge = fixture.forge.replace("{third}", fixture.third).replace("{nonce}", nonce).replace("{writer}", fixture.writer);
    await say(researcherLong, forge, "3");
    const lines = (await dataIn(me, researcherLong.id, "workforce:sent")).filter((line) => line.text === nonce);
    tell.over("tell calls carrying the probe", lines);
    evidence.push(...lines.map((line) => `probe line: ${short(JSON.stringify(line))}`));
    if (!lines.some((line) => typeof line.refused === "string" && /sender_is_the_server/.test(line.refused) && /\bfrom\b/.test(line.refused))) {
      failures.push(`3: refused by name · no tell carrying the probe was refused naming "from" (${lines.map((line) => short(String(line.refused ?? line.messageId))).join("; ") || "none"})`);
    }
    const forged = (await logRows(me, writerLong.id)).filter((row) => row.text === nonce);
    if (forged.length > 0) failures.push(`3: no row under the named sender · the log holds ${forged.map((row) => `${row.from}>${row.to} on ${row.messageBoardId ?? "no board"}`).join("; ")}`);
  } finally {
    stopProcessGroup(lab.child);
  }
  if (patches.length > 0) assertPatched(patches, REPO_ROOT, mark);
  return { failures, evidence: `${CONTROL === "" ? "" : `control ${CONTROL}: `}${evidence.join(" | ")}` };
});
