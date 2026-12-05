/** What this run proves is `goal.md` beside this file. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { crashAndRestart } from "../../lib/index.mts";
import { readConversation, readCutTurn } from "../../lib/crash-reads.mts";
import { buildKitchenSink, startKitchenSink, type KitchenSinkServer } from "../../lib/kitchen-sink.mts";
import { goal } from "../../lib/goal.mts";
import { KITCHEN_SINK_USER_ID } from "../../../apps/kitchen-sink/lib/kitchen-sink-principal.ts";

const PORT = 3071;
const FLOW = "claude-code-session";
/** The model the scripted Claude Code offers. It runs none. */
const MODEL = "scripted-claude-code";
/** The engine's stale threshold plus a sweep, and then some: when the cut turn must be listed. */
const CUT_TURN_MS = 150_000;
/** What the app logs at start on the dev profile's SQLite with no database URL; anything else is not the scratch file. */
const SCRATCH_STORE_LINE = "[flowstate] profile=dev store=sqlite durable=true interruptedScan=true";

await goal("kitchen-sink-harness › it survives a crash mid-turn", { model: "n/a", issue: "FIX-2407" })
  .control("fresh-store", { mustFail: ["conversation"], alsoRed: ["cut-turn"] })
  .setup(async ({ scratch, control, say, until, defer }) => {
    // The checkout a session's worktree is cut from: one commit, so it has a HEAD.
    const repo = join(scratch, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "README.md"), "# Repo\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: repo });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Start");
    if (process.env.GOAL_SKIP_BUILD !== "1") buildKitchenSink();

    const store = join(scratch, "flowstate.db");
    // The dev profile, whatever the shell holds: a database URL or `FSD_ENV=prod` would put the
    // app on Postgres, and this goal (and its control's restart) would write into that database.
    const serve = async (file: string): Promise<KitchenSinkServer> => {
      const server = await startKitchenSink(PORT, {
        FSD_ENV: "dev",
        FSD_DB_URL: "",
        DATABASE_URL: "",
        STORE_TYPE: "sqlite",
        KITCHEN_SINK_STORE_FILE: file,
        KITCHEN_SINK_HARNESS_WORKSPACE: repo,
        XDG_STATE_HOME: join(scratch, "state"),
      });
      if (!server.log().includes(SCRATCH_STORE_LINE)) {
        server.stop();
        throw new Error(`setup: the app is not on the scratch SQLite store (want "${SCRATCH_STORE_LINE}"):\n${server.log().slice(-2000)}`);
      }
      return server;
    };
    let served = await serve(store);
    defer(() => served.stop());

    const before = createClient({ userId: KITCHEN_SINK_USER_ID, baseUrl: served.origin });
    const session = await before.flow(FLOW).createSession({ state: { model: MODEL } });
    const said = `Say hello. The code word is heron-${Date.now() % 100_000}.`;

    // An earlier turn, ended.
    const first = await before.flow(FLOW).send("turn", { prompt: said }, { sessionId: session.id });
    const firstEnd = await first.wait({ timeoutMs: 120_000 });
    if (firstEnd.status !== "completed") throw new Error(`setup: the first turn ended ${firstEnd.status}`);

    // The coding turn the crash cuts, held open by the script. Kill only once it reads as running: never on a timer.
    const held = await before.flow(FLOW).send("turn", { prompt: "[slow] Add a line to README.md." }, { sessionId: session.id });
    const status = await until(async () => (await held.status()).status, (s) => s === "in_progress", { ms: 15_000 });
    if (status !== "in_progress") throw new Error(`setup: the held turn never read as running: ${status}`);
    say(`before the kill: ${JSON.stringify({ session: session.id, ended: first.id, cut: held.id })}`);

    const next = control === "fresh-store" ? join(scratch, "fresh.db") : store;
    served = await crashAndRestart(served.child, () => serve(next));
    say(`served again on ${next === store ? "the same store" : "a fresh store"}`);
    const me = createClient({ userId: KITCHEN_SINK_USER_ID, baseUrl: served.origin });
    return { me, session: session.id, said, ended: first.id, cut: held.id };
  })
  .it("the session still shows the person's first prompt and its turn", async ({ me, session, said, ended, check, evidence }) => {
    const lost = await readConversation(me, session, said, [ended]);
    if (check("conversation", lost === undefined, lost ?? "")) evidence(`crashed mid-turn, served again; session ${session} kept turn ${ended}`);
  })
  .it("the cut turn is listed interrupted, not running", async ({ me, session, cut, check, evidence }) => {
    const cutTurn = await readCutTurn(me, session, cut, CUT_TURN_MS);
    if (check("cut-turn", cutTurn === undefined, cutTurn ?? "")) evidence(`${cut} listed interrupted and not running`);
  })
  .run();
