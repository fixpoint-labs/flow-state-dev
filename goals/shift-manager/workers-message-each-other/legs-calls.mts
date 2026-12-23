/**
 * Legs 10 and 10c (FIX-2239; FIX-3300: rebuilt on `askSession`): a worker puts a question to
 * another worker and waits for the answer in the same request, on the pair's message board.
 * Assertions are tagged `<leg>:<name>`. See goal.md.
 *
 * Helper A makes every question. A turn that waits parks on the wait gate, so it is read until
 * it ends, not until it first stops running (`talkThrough`). Leg 10b, a wait queued behind a
 * person's stop, went with the message's wait: a question lands in the recipient's session on
 * the board, which never stops for a person.
 */
import {
  callsIn,
  linesIn,
  logOf,
  pairBoard,
  boardSessionOf,
  quiet,
  receivedIn,
  sleep,
  HELPER_A,
  HELPER_B,
  RESEARCHER,
  SESSION_QUESTION,
  type Call,
  type Connected,
  type LegResult,
  type Row,
  type Turn,
  type World,
} from "./legs.mts";

type SessionSummary = { id: string; flowKind: string };
/** A question's row: a message row with the wait's own fields. */
type CallRow = Row & { at: number; deadlineAt?: number; waitEndedAt?: number; answeredBy?: string; inReplyTo?: string; messageBoardId?: string; toSession?: string };

const ENDED = new Set(["completed", "failed", "aborted", "cancelled", "errored", "expired"]);
/** The host's wait default this run sets (`DEVTEAM_WAIT_DEFAULT_MS`, run.mts). */
export const WAIT_DEFAULT_MS = 8_000;
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 500);

/** A turn, read until its request ends: a question parks it on a wait, which isn't an end. */
export async function talkThrough(world: World, leg: string, worker: string, session: SessionSummary, words: string, timeoutMs = 180_000): Promise<Turn & { seen: string[]; seenAt: number[] }> {
  const { alice } = world;
  const client = alice.flow(session.flowKind);
  const requestId = (await client.send("respond", { message: words }, { sessionId: session.id })).id;
  const seen: string[] = [];
  const seenAt: number[] = [];
  let status = "timed-out";
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(500)) {
    const now = (await client.request(requestId).status().catch(() => undefined))?.status;
    if (now !== undefined && seen.at(-1) !== now) {
      seen.push(now);
      seenAt.push(Date.now());
    }
    if (now !== undefined && ENDED.has(now)) {
      status = now;
      break;
    }
  }
  const mine = (await linesIn(alice, session.id)).filter((l) => l.requestId === requestId && l.role === "assistant");
  const turn = { leg, worker, words, sessionId: session.id, requestId, status, reply: mine.at(-1)?.text ?? `no reply (${status})`, calls: [] as Call[], seen, seenAt };
  // A parked call writes an empty output; its replay writes the real one.
  turn.calls = (await callsIn(alice, session.id, SESSION_QUESTION)).filter((c) => c.requestId === requestId && c.output != null && typeof c.output === "object");
  world.turns.push(turn);
  return turn;
}

const callRows = async (who: Connected) => (await logOf(who)) as CallRow[];

/** Leg 10: a question answered in turn, on the pair's board, and no second line. */
export async function leg10(world: World): Promise<LegResult> {
  const r: LegResult = { failures: [], notes: [] };
  const { alice } = world;
  const researcher = world.conversation[RESEARCHER]!;
  const helperA = world.conversation[HELPER_A]!;
  const board = pairBoard(HELPER_A, RESEARCHER);
  const receivedBefore = (await receivedIn(alice, helperA.id)).length;
  const researcherBefore = (await receivedIn(alice, researcher.id)).length;

  const asked = await talkThrough(
    world,
    "10",
    HELPER_A,
    helperA,
    `Put this question to ${RESEARCHER} with askSession, so you get the answer now: "What is seven times six? Answer with the number only." Then tell me what it answered.`,
  );
  const call = asked.calls.find((c) => c.args.to === RESEARCHER);
  if (call === undefined || call.output?.status !== "answered" || !String(call.output?.answer ?? "").includes("42") || !asked.reply.includes("42")) {
    r.failures.push(`10:answer-in-turn — Helper A's turn (${asked.status}) didn't get 42 back as its question's result and say it: calls ${show(asked.calls.map((c) => ({ args: c.args, output: c.output })))}; reply ${asked.reply.slice(0, 200)}`);
  } else {
    // The answer is the output of an onMessageReceived request in Researcher's session on the board.
    const researcherOn = await boardSessionOf(alice, RESEARCHER, board);
    const requests = researcherOn === undefined ? [] : await alice.routes.requests(researcherOn.id);
    const answering = requests.find((q) => (q.result?.output as { reply?: unknown } | undefined)?.reply === call.output.answer);
    if (answering === undefined) r.failures.push(`10:answer-in-turn — no request in Researcher's session on ${board} outputs the answer Helper A got`);
    if (!asked.seen.includes("suspended")) r.failures.push(`10:answer-in-turn — Helper A's request never read as parked on a wait: ${show(asked.seen)}`);
    r.notes.push(`question ${call.output.sent} answered "${String(call.output.answer).slice(0, 80)}" in Researcher's request ${answering?.id}; Helper A's request went ${asked.seen.join(" > ")}`);
  }
  await quiet(alice, 180_000);
  if (call !== undefined && typeof call.output?.sent === "string") {
    const rows = await callRows(alice);
    const question = rows.find((m) => m.id === call.output.sent);
    if (question === undefined || question.messageBoardId !== board || question.deadlineAt === undefined) {
      r.failures.push(`10:on-the-board — the question isn't on ${board} with a deadline: ${show(question)}`);
    }
    // The one answer is a row on the board, the one the question's answeredBy names: any other row from Researcher is a second line.
    const after = rows.filter((m) => m.from === RESEARCHER && m.to === HELPER_A && question !== undefined && m.at >= question.at && m.id !== question.answeredBy);
    const heard = (await receivedIn(alice, helperA.id)).length - receivedBefore;
    const heardByResearcher = (await receivedIn(alice, researcher.id)).length - researcherBefore;
    if (after.length > 0 || heard > 0 || heardByResearcher > 0) {
      r.failures.push(
        `10:no-second-line — after the question Researcher sent Helper A ${after.length} other message(s), and the long sessions gained ${heard} (Helper A) and ${heardByResearcher} (Researcher) received item(s): ${show(after.map((m) => m.text.slice(0, 80)))}`,
      );
    }
  }
  return r;
}

/** Leg 10c: two questions in one step, and a question the caller can't mark. */
export async function leg10c(world: World): Promise<LegResult> {
  const r: LegResult = { failures: [], notes: [] };
  const { alice } = world;
  const helperA = world.conversation[HELPER_A]!;
  const both = await talkThrough(
    world,
    "10c",
    HELPER_A,
    helperA,
    `In one single step, make two askSession calls at the same time, as parallel tool calls: one to "${RESEARCHER}" with prompt "ping one?" and one to "${HELPER_B}" with prompt "ping two?". Then tell me what each returned.`,
  );
  const waits = both.calls;
  if (waits.length < 2) {
    r.failures.push(`10c:one-wait-per-step — Helper A made ${waits.length} askSession call(s), not two: ${show(waits.map((c) => c.args))}`);
  } else if (!waits.some((c) => /^(wait_already_pending|one_wait_per_turn)/.test(String(c.output?.error ?? "")))) {
    r.failures.push(`10c:one-wait-per-step — neither of the two questions was refused for a wait already pending: ${show(waits.map((c) => c.output))}`);
  }
  await quiet(alice, 180_000);

  // A row's deadline is server-set from askSession only (FIX-2318): none without a question some turn made.
  const sessions = await alice.routes.sessions();
  const callIds = new Set<string>();
  for (const s of sessions) {
    for (const c of await callsIn(alice, s.id, SESSION_QUESTION).catch((): Call[] => [])) {
      if (typeof c.output?.sent === "string") callIds.add(c.output.sent);
    }
  }
  const unset = (await callRows(alice)).filter((m) => m.deadlineAt !== undefined && !callIds.has(m.id));
  if (unset.length > 0) r.failures.push(`10c:not-settable — ${unset.length} row(s) carry a deadline no askSession set: ${show(unset.map((m) => m.id))}`);
  return r;
}
