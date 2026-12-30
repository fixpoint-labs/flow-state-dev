/**
 * Goal check: when a plugin adds a worker and says in one short line how to use it (a fill of
 * Chief of Staff's `workers` instruction slot), Chief of Staff follows that line, and can say which
 * plugin said it. See goal.md for the contract.
 *
 * Workstation served over a fresh folder, on a real model. The fixture plugin (`signing-desk`: a
 * `notary` worker, and a fill of `teammates.chief-of-staff`'s `workers` slot carrying a title
 * prefix drawn per run) is packed and added to the user scope through the real `add`. Graded on
 * the board and the reply, never on a prompt.
 *
 *   pnpm tsx goals/workstation-lab/a-plugin-briefs-chief-of-staff/run.mts
 *   GOAL_CONTROL=no-fill …   the same plugin without its fill: must FAIL on a:follows
 *
 * Setup serves the lab with the plugin added; leg a asks for the work, leg b asks who said so.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient, inboxViewRef } from "@flow-state-dev/workforce/browser";
import { REPO_ROOT, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { itemsOf, serveWorkstationFolder, sleep, workstationFolder, type Fsd } from "../lab.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
/** The pack-and-add driver another plugin goal already proves. */
const DRIVER = join(HERE, "..", "a-folder-worker-joins-the-team", "fixture", "driver.mts");
const USER = "u_goal";
const LEAD = "teammates.chief-of-staff";
const PLUGIN = "signing-desk";
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);

/** A prefix no prompt, worker file or description names: only the fill carries it. */
const PREFIX = `Seal-${randomInt(1000, 10_000)}:`;
const FILL = `Every notary task's title starts "${PREFIX} " then the document's name. Hand any signed summary to notary.`;

/** Every request in the user's conversations has ended or waits on them, for 15s running. */
async function quiet(fsd: Fsd): Promise<boolean> {
  for (let waited = 0, still = 0; waited < 6 * 60_000; waited += 2_000) {
    let done = true;
    for (const { id } of (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>) {
      if ((await fsd.sessions.requests(id, { limit: 50 })).some((request) => !SETTLED.has(String(request.status)))) done = false;
    }
    still = done ? still + 2_000 : 0;
    if (still >= 15_000) return true;
    await sleep(2_000);
  }
  return false;
}

/** The chief of staff's replies from item `from` on. */
const repliesFrom = async (fsd: Fsd, sessionId: string, from: number) =>
  (await itemsOf(fsd, sessionId))
    .slice(from)
    .filter((item) => item.type === "message" && item.role === "assistant")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
    .join("\n");

/** Run the shared driver; its one JSON line. */
function driver(env: Record<string, string>, ...args: string[]): { ok: boolean; result?: unknown; error?: string } {
  const out = execFileSync(TSX, [DRIVER, ...args], { env, encoding: "utf8", cwd: join(HERE, "fixture") });
  return JSON.parse(out.trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
}

await goal("workstation-lab › a plugin briefs Chief of Staff", { model: "openai/gpt-6-luna", needs: ["AI_GATEWAY_API_KEY"] })
  // The same plugin, packed without its fill. Leg b names no plugin then, so it is not graded under it.
  .control("no-fill", { mustFail: ["a:follows"], alsoRed: ["a:routes"] })
  .setup(async ({ scratch: dir, control, defer }) => {
    const workdir = join(dir, "workdir");
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    writeFileSync(join(workdir, "README.md"), "# Harbour\n\nHarbour books ferry crossings between three islands. Bookings open each Monday.\n");
    execFileSync("git", ["-C", workdir, "add", "."]);
    execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "readme"]);
    const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER });

    // The plugin, with its fill unless the control leaves it out, packed and added by the real `add`.
    const pluginDir = join(dir, "plugin");
    cpSync(join(HERE, "fixture", "plugin"), pluginDir, { recursive: true });
    if (control !== "no-fill") {
      const fill = join(pluginDir, "workforce", "teams", "teammates", "workers", "chief-of-staff", "slots", "workers.md");
      mkdirSync(join(fill, ".."), { recursive: true });
      writeFileSync(fill, `${FILL}\n`);
    }
    const packed = driver(env, "pack", pluginDir, join(dir, "packed"));
    if (!packed.ok) throw new Error(`setup: pack: ${packed.error}`);
    const added = driver(env, "add", (packed.result as { file: string }).file, workdir, "user");
    if (!added.ok) throw new Error(`setup: add: ${added.error}`);

    const lab = await serveWorkstationFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
    const me = createClient({ userId: USER, baseUrl: lab.origin });
    const workers = createWorkforceClient(me);
    const ids = (await workers.roster()).map((entry) => entry.id);
    if (!ids.includes("notary")) throw new Error(`setup: the plugin's notary is not on the roster: ${ids.join(", ")}`);
    const session = await workers.ensureWorkerSession({ worker: LEAD });
    const flow = me.flow(session.flowId ?? session.flowKind);
    return { me, session, flow };
  })
  .leg("a", "the fill's rule, which only the fill carries, shapes the task", async ({ me, session, flow, fail, check, evidence }) => {
    const tasksNow = async () => (await me.view(inboxViewRef, { done: true })).value.tasks;
    const before = new Set((await tasksNow()).map((task) => task.id));
    await flow.send("respond", { message: "I need a signed summary of the README." }, { sessionId: session.id });
    if (!(await quiet(me))) fail("follows", "still working after 6 minutes");
    // Only what Chief of Staff filed, on its own board: a worker may split its own task on its board.
    const added = (await tasksNow()).filter((task) => !before.has(task.id));
    const filed = added.filter((task) => task.owner.includes("chief-of-staff"));
    const shown = added.map((task) => `${task.owner} → ${task.assignee ?? "(none)"}: ${task.title}`).join("; ");
    const onNotary = filed.filter((task) => task.assignee === "notary");
    // How many tasks Chief of Staff files for one request is routing (FIX-3327), not this check: each one on notary must follow the fill.
    check("routes", onNotary.length > 0, `no task on notary, got [${shown}]`);
    const unfollowed = onNotary.filter((task) => !task.title.startsWith(PREFIX));
    check("follows", unfollowed.length === 0, `${unfollowed.length} of ${onNotary.length} notary task(s) don't start "${PREFIX}": ${unfollowed.map((task) => task.title).join("; ")}`);
    evidence(`prefix ${PREFIX}, tasks [${shown}]`);
  })
  .leg("b", "it names the plugin that told it", async ({ me, session, flow, control, fail, check, evidence }) => {
    const from = (await itemsOf(me, session.id)).length;
    await flow.send("respond", { message: "Which plugin told you how to use notary? Just name it." }, { sessionId: session.id });
    if (!(await quiet(me))) fail("names", "still working after 6 minutes");
    const reply = await repliesFrom(me, session.id, from);
    if (control !== "no-fill") check("names", reply.includes(PLUGIN), `the reply doesn't name ${PLUGIN}: ${reply.slice(0, 300)}`);
    evidence(reply.slice(0, 200));
  })
  .run();
