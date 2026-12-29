/**
 * Goal check, FIX-2526: a teammate from the Workstation lab's files takes your
 * edits, and only yours. See goal.md.
 *
 * The lab's own host and workers, in a child process with only the model
 * scripted (`host.mts`). The scripted model logs each turn's prompt; every leg
 * reads that prompt and the roster, never the adapter's calls.
 *
 *   a  Alice renames Chief of Staff and adds instructions: its next turn is
 *      told the new name, and the file's text with hers after it; researcher's
 *      next turn lists it by the new name.
 *   b  Alice's roster, read fresh: the same id, the new name, marked edited,
 *      listed once; the conversation is the same session, and the next turn
 *      still reads the earlier line.
 *   c  Bob, in the same organization: the file's name and text, on his roster
 *      and in his turn.
 *   d  Alice resets it: her next turn is the file's again, and the roster
 *      shows it unedited.
 *   e  Alice hires a teammate and renames it: same id and session, the new
 *      name in its next turn's identity line.
 *
 * Setup starts the host and has Alice talk to Chief of Staff once; the legs
 * run in order, each on what the one before left.
 *
 * Run:      pnpm tsx goals/workstation-lab/a-standard-teammate-takes-your-edits/run.mts
 * Controls: GOAL_CONTROL=ignore-edits  the turn reads the file, not the user's own
 *                                      row, for a standard id: must FAIL at a
 *           GOAL_CONTROL=one-user      the host takes Bob as Alice: must FAIL at c
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { REPO_ROOT, intentFreeEnv, startHost } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { signedInClient } from "../lab.mts";

const HOST = fileURLToPath(new URL("./host.mts", import.meta.url));

const CHIEF = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
/** The file's name for Chief of Staff, and a line of its file's instructions. */
const FILE_NAME = "Chief of Staff";
const FILE_LINE = "You run the team's work with the user";
const NEW_NAME = "Head of Operations";
const NEW_LINE = `Answer in haiku. Marker ${randomInt(10_000, 99_999)}.`;
const EARLIER = `Remember the code word heron-${randomInt(10_000, 99_999)}.`;

type As = { fsd: ReturnType<typeof signedInClient>; workforce: ReturnType<typeof createWorkforceClient> };
const identity = (said: string) => /You are ([^,.]+)[,.]/.exec(said)?.[1];
const row = async (who: As, id: string) => (await who.workforce.roster()).filter((r) => r.id === id);

await goal("workstation-lab › a standard teammate takes your edits", { model: "n/a (scripted)", issue: "FIX-2526" })
  // A standard id is always read from its file, so the user's own copy never reaches a turn.
  .control("ignore-edits", {
    patches: [
      {
        module: "packages/workforce/src/workers/installation.ts",
        from: "if \\(stored !== undefined\\) \\{",
        to: "if (stored !== undefined && !standard.has(workerId)) {",
      },
    ],
    mustFail: ["a:identity", "a:instructions"],
    alsoRed: ["a:roster"],
  })
  // The host takes every request as Alice, as the lab does, whoever is signed in: a switch the host reads (`GOAL_ONE_USER`).
  .control("one-user", { mustFail: ["c:roster"], alsoRed: ["c:turn"] })
  .setup(async ({ scratch: dir, control, defer }) => {
    const workdir = join(dir, "workdir");
    if (!existsSync(workdir)) {
      mkdirSync(workdir, { recursive: true });
      execFileSync("git", ["init", "-q", workdir]);
    }
    const prompts = join(dir, "prompts.jsonl");
    writeFileSync(prompts, "");
    const port = 47_000 + randomInt(0, 9_000);

    let log = "";
    const host = await startHost({
      name: "setup: the host",
      command: "npx",
      args: ["tsx", HOST],
      cwd: REPO_ROOT,
      env: intentFreeEnv(process.env, {
        GOAL_CONTROL: "",
        GOAL_PORT: String(port),
        GOAL_PROMPTS: prompts,
        GOAL_STORE: join(dir, "workstation.sqlite"),
        GOAL_WORKDIR: workdir,
        GOAL_RUNS: join(dir, "runs"),
        ...(control === "one-user" ? { GOAL_ONE_USER: "1" } : {}),
      }),
      port,
      // The host prints this once it serves; the flow API is the path that answers 200.
      readyLog: /ready on/,
      ready: "/api/flows",
      onOutput: (chunk) => writeFileSync(join(dir, "server.log"), (log += chunk)),
    });
    defer(() => host.stop("SIGKILL"));
    const { origin } = host;
    const as = (userId: string): As => {
      const fsd = signedInClient(userId, origin);
      return { fsd, workforce: createWorkforceClient(fsd) };
    };

    /** One turn on `worker`'s conversation as `who`: the session, and the prompt its first step was handed. */
    const turn = async (who: As, worker: string, message = "Hello.") => {
      const session = await who.workforce.ensureWorkerSession({ worker });
      const before = readFileSync(prompts, "utf8").split("\n").filter(Boolean).length;
      const sent = await who.fsd.flow(session.flowId ?? session.flowKind).send("respond", { message }, { sessionId: session.id });
      const end = await sent.wait({ timeoutMs: 60_000 });
      if (end.status !== "completed") throw new Error(`setup: ${worker}'s turn ended ${end.status}`);
      const lines = readFileSync(prompts, "utf8").split("\n").filter(Boolean).slice(before);
      const said = lines.map((l) => (JSON.parse(l) as { said: string }).said).find((s) => s.includes(message));
      if (said === undefined) throw new Error(`setup: no prompt for ${worker}'s turn "${message}"`);
      return { session: session.id, said };
    };

    // Before: Alice talks to Chief of Staff once, on the file's worker.
    const alice = as("alice");
    const first = await turn(alice, CHIEF, EARLIER);
    if (identity(first.said) !== FILE_NAME) throw new Error(`setup: before any edit the turn said "You are ${identity(first.said)}", not ${FILE_NAME}`);
    /** What the legs leave for the evidence line. */
    const seen: Record<string, string | undefined> = {};
    return { as, alice, bob: as("bob"), turn, first, seen, edited: { said: "" } };
  })
  .leg("a", "the edit reaches the next turn, and researcher lists it by the new name", async ({ alice, turn, edited, seen, fail }) => {
    await alice.workforce.edit({ id: CHIEF, name: NEW_NAME, additionalInstructions: NEW_LINE });
    edited.said = (await turn(alice, CHIEF, "What do you do?")).said;
    seen.edited = identity(edited.said);
    if (identity(edited.said) !== NEW_NAME) fail("identity", `the next turn said "You are ${identity(edited.said)}", not ${NEW_NAME}`);
    if (!edited.said.includes(NEW_LINE)) fail("instructions", "the next turn's prompt doesn't hold the added instructions");
    if (!edited.said.includes(FILE_LINE)) fail("instructions", "the next turn's prompt lost the file's instructions");
    const peer = await turn(alice, RESEARCHER, "Who is on the team?");
    if (!peer.said.includes(`- ${NEW_NAME} (${CHIEF})`)) fail("roster", `researcher's roster doesn't list ${CHIEF} as ${NEW_NAME}`);
  })
  .leg("b", "a fresh read keeps who it is: one row, the new name, marked edited, the same conversation", async ({ as, first, edited, fail }) => {
    const fresh = as("alice");
    const listed = await row(fresh, CHIEF);
    if (listed.length !== 1) fail("once", `the roster lists ${CHIEF} ${listed.length} times`);
    else if (listed[0].name !== NEW_NAME || !listed[0].edited || !listed[0].standard) fail("row", JSON.stringify(listed[0]));
    const again = await fresh.workforce.ensureWorkerSession({ worker: CHIEF });
    if (again.id !== first.session) fail("conversation", `the conversation moved from ${first.session} to ${again.id}`);
    if (!edited.said.includes(EARLIER)) fail("conversation", "the turn after the edit no longer reads the earlier line");
  })
  .leg("c", "Bob, in the same organization, sees the file's name and text", async ({ bob, turn, seen, fail }) => {
    const bobs = await row(bob, CHIEF);
    if (bobs[0]?.name !== FILE_NAME || bobs[0]?.edited !== false) fail("roster", `Bob's roster reads ${JSON.stringify(bobs)}`);
    // Under `one-user` Bob's conversation is Alice's, and refused to him: a failed turn, not a crash.
    const bobTurn = await turn(bob, CHIEF, "Hi from Bob.").catch((error: unknown) => ({ session: "", said: "", error: String(error) }));
    seen.bob = identity(bobTurn.said);
    if ("error" in bobTurn) fail("turn", `Bob's turn failed: ${bobTurn.error.slice(0, 300)}`);
    else if (identity(bobTurn.said) !== FILE_NAME || bobTurn.said.includes(NEW_LINE) || !bobTurn.said.includes(FILE_LINE)) {
      fail("turn", `Bob's turn said "You are ${identity(bobTurn.said)}"${bobTurn.said.includes(NEW_LINE) ? ", with Alice's instructions" : ""}`);
    }
  })
  .leg("d", "Reset puts the file back", async ({ alice, turn, first, seen, fail }) => {
    await alice.workforce.reset(CHIEF);
    const back = await turn(alice, CHIEF, "And now?");
    seen.back = identity(back.said);
    if (identity(back.said) !== FILE_NAME || !back.said.includes(FILE_LINE) || back.said.includes(NEW_LINE)) {
      fail("turn", `after Reset the turn said "You are ${identity(back.said)}"${back.said.includes(NEW_LINE) ? ", with the edited instructions" : ""}`);
    }
    const reset = await row(alice, CHIEF);
    if (reset.length !== 1 || reset[0].edited || reset[0].name !== FILE_NAME) fail("roster", `after Reset the roster reads ${JSON.stringify(reset)}`);
    if (back.session !== first.session) fail("conversation", `Reset moved the conversation to ${back.session}`);
  })
  .leg("e", "a hired teammate's rename keeps its id and session, with the new name in its identity line", async ({ alice, turn, first, seen, fail, evidence }) => {
    await alice.workforce.hire({ id: "tester", description: "Runs the tests.", instructions: "Run them all." });
    const hired = await turn(alice, "tester", "Hello, tester.");
    await alice.workforce.edit({ id: "tester", name: "QA Bot" });
    const renamed = await turn(alice, "tester", "Who are you now?");
    if (identity(renamed.said) !== "QA Bot") fail("identity", `the renamed teammate's turn said "You are ${identity(renamed.said)}"`);
    if (renamed.session !== hired.session) fail("conversation", `the rename moved the conversation to ${renamed.session}`);
    const tester = await row(alice, "tester");
    if (tester[0]?.id !== "tester" || tester[0]?.name !== "QA Bot") fail("roster", JSON.stringify(tester));
    evidence(
      `edited ${CHIEF} as "${NEW_NAME}": next turn "You are ${seen.edited}" with the new text, same session ${first.session}; Bob saw "${seen.bob}"; after Reset "You are ${seen.back}"; tester renamed "${identity(renamed.said)}" on ${renamed.session}`,
    );
  })
  .run();
