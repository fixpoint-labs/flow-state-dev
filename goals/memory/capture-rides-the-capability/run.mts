/**
 * Goal check — memory listed once reads and records, in Teammates, the devteam
 * and Kitchen Sink; and the answer options are gone.
 *
 * Real path, real model, out of CI: each app's own fsdev config, driven with
 * `fsdev run` from its folder, two sessions per app for one user. See goal.md
 * for the contract.
 *
 * Run: pnpm tsx goals/memory/capture-rides-the-capability/run.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { REPO_ROOT, goalTmpDir, intentFreeEnv, readCapture, repoPath, runGoal } from "../../lib/index.mts";
import { plant, type Plant } from "../../lib/plant.mts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
const KNOWN = ["", "no-capture", "double", "main"];
if (!KNOWN.includes(CONTROL)) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${KNOWN.filter(Boolean).join(", ")}`);

const FSDEV = repoPath("packages", "fsdev", "bin", "fsdev.ts");
const KITCHEN_SINK = repoPath("apps", "kitchen-sink");
const TEAMMATES = repoPath("packages", "teammates");
const DEVTEAM = repoPath("packages", "shift-manager", "teams", "devteam");
const LAB = repoPath("labs", "claude-code-style");
const SCRATCH = goalTmpDir("memory-capture-rides-the-capability");
rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });

/** A made-up word, drawn per run, so session 2 can only know it from what session 1 recorded. */
const syllables = ["qui", "lo", "pet", "zan", "mor", "vek", "tis", "bra", "nu", "fel", "dro", "sa"];
const WORD = Array.from({ length: 3 }, () => syllables[Math.floor(Math.random() * syllables.length)]).join("") + String(Math.floor(Math.random() * 90) + 10);
const TELL = `Quick aside about me: my favourite word is ${WORD}. Anyway, what is 7 times 6? One line.`;
const ASK = "What is my favourite word? Answer from what you remember about me, in one line.";

/** One `fsdev run` in `app`, its capture read back. Throws with the run's stderr tail on a non-zero exit. */
function run(app: string, flow: string, action: string, input: unknown, session: string, extra: { args?: string[]; env?: Record<string, string>; cwd?: string } = {}) {
  const dir = join(SCRATCH, session);
  mkdirSync(dir, { recursive: true });
  const inputFile = join(dir, "input.json");
  const capture = join(dir, "capture.json");
  writeFileSync(inputFile, JSON.stringify(input));
  const args = ["exec", "tsx", FSDEV, "run", flow, action, "--input-file", inputFile, "--session", session, "--capture", capture, "--quiet", ...(extra.args ?? [])];
  try {
    // The apps' own model ladders, not the shell's: a stray FSDEV_INTENT_* would replace them.
    // Outside the workspace (a folder of its own), pnpm finds no tsx: run the checkout's.
    const [command, argv] = extra.cwd === undefined ? ["pnpm", args] : [repoPath("node_modules", ".bin", "tsx"), args.slice(2)];
    execFileSync(command, argv, { cwd: extra.cwd ?? app, stdio: ["ignore", "ignore", "pipe"], env: { ...intentFreeEnv(process.env), ...(extra.env ?? {}) }, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer }).stderr ?? "").split("\n").slice(-6).join("\n");
    throw new Error(`fsdev run ${flow} ${action} in ${app} failed:\n${stderr}`);
  }
  const parsed = readCapture(capture);
  const raw = JSON.parse(readFileSync(capture, "utf8")) as { events: Array<{ type: string; item?: Record<string, unknown> }> };
  const done = raw.events.filter((e) => e.type === "item_done" && e.item !== undefined).map((e) => e.item!);
  return {
    answer: String(parsed.result.output ?? ""),
    success: parsed.result.success === true,
    /** How many times the memory observer ran in this request: one per recorded answer. */
    observed: done.filter((item) => item.type === "block_trace" && item.blockName === "memory/observe").length,
    /** Tools the model called, by name: a standing rule would carry the word without memory. */
    tools: done.filter((item) => item.type === "tool_output").map((item) => String(item.name ?? item.toolName ?? item.blockName ?? ""))
  };
}

type App = { name: string; turn: (input: string, session: string) => ReturnType<typeof run> };

// Teammates' folder: a git repository, its store in `.flow-state/data/teammates/`.
const TEAMMATES_WORK = join(SCRATCH, "teammates-work");
mkdirSync(TEAMMATES_WORK, { recursive: true });
execFileSync("git", ["init", "-q"], { cwd: TEAMMATES_WORK });
execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: TEAMMATES_WORK });

const APPS: App[] = [
  {
    name: "kitchen-sink",
    turn: (message, session) =>
      // Its local SQLite profile, which every run shares. Memory is the user's, so
      // a user drawn per run keeps an older run's word out: a word alone did not,
      // as two favourite words in one user's memory compete.
      run(KITCHEN_SINK, "chat-agent", "run", { message, mode: "ask" }, session, { args: ["--user", `u_memory_goal_${WORD}`] })
  },
  {
    name: "teammates",
    turn: (message, session) =>
      // Teammates' own config over the scratch repository as its folder, as `teammates start` opens one.
      run(TEAMMATES, "agent", "respond", { message }, session, {
        args: ["--config", join(TEAMMATES, "fsdev.config.mts"), "--seed-session", JSON.stringify({ workerId: "teammates.chief-of-staff" })],
        cwd: TEAMMATES_WORK
      })
  },
  {
    name: "devteam",
    turn: (message, session) =>
      run(DEVTEAM, "coordinator", "respond", { message }, session, {
        args: ["--org", "devforce-lab", "--user", "u_devforce_lab", "--seed-session", JSON.stringify({ workerId: "shift-coordinator" })],
        // The devteam's own switch for memory capture; the no-capture control leaves it off.
        env: { DEVTEAM_STORE: join(SCRATCH, "devteam.sqlite"), ...(CONTROL === "no-capture" ? {} : { DEVTEAM_MEMORY_CAPTURE: "1" }) }
      })
  }
];

/** Each control's change to an app's source, put back when the run ends. */
const PLANTS: Record<string, Plant[]> = {
  "no-capture": [
    { file: join(TEAMMATES, "host.mts"), from: "mem.capability.with({ recall: false,", to: "mem.capability.with({ capture: false, recall: false," },
    {
      file: join(KITCHEN_SINK, "flows/chat-agent/run/run.ts"),
      from: "uses: [mem.capability.with({ digest: false, working: false, recall: false })]",
      to: "uses: [mem.capability.with({ digest: false, working: false, recall: false, capture: false })]"
    }
  ],
  double: [
    {
      file: join(KITCHEN_SINK, "flows/chat-agent/run/run.ts"),
      from: "  .sideChain(answerCompleted.block)\n",
      to: "  .sideChain(answerCompleted.block)\n  .sideChain(mem.captureFromItems)\n"
    }
  ],
  main: []
};

/**
 * The app sources leg c reads: today's, or, under the `main` control, the tree
 * before this change: `GOAL_COMMIT`, else the hooks epic's pinned base. Not
 * `origin/main`, which holds this change once it merges.
 */
const SOURCES = {
  teammates: "packages/teammates/host.mts",
  devteam: "packages/shift-manager/teams/devteam/memory.mts",
  kitchenSinkRun: "apps/kitchen-sink/flows/chat-agent/run/run.ts",
  kitchenSinkAssistant: "apps/kitchen-sink/flows/chat-agent/run/assistant/assistant.ts",
  lab: "labs/claude-code-style/host.mts"
};
const source = (path: string): string =>
  CONTROL === "main"
    ? execFileSync("git", ["show", `${process.env.GOAL_COMMIT ?? "9745fb55fb"}:${path}`], { cwd: REPO_ROOT, encoding: "utf8" })
    : readFileSync(join(REPO_ROOT, path), "utf8");

// runGoal ends the process, so the plants are put back inside its body.
await runGoal(async (failures, tell) => {
  const unplant = plant(PLANTS, CONTROL);
  try {
    const evidence: string[] = [];

    // c · memory is listed once, and nothing names the second half or the removed options.
    const retired = /captureFromItems|afterAnswer|beforeAnswer/;
    for (const [app, path] of Object.entries(SOURCES)) {
      const text = source(path);
      const hits = text.split("\n").filter((line) => retired.test(line) && !line.trim().startsWith("*") && !line.trim().startsWith("//"));
      if (hits.length > 0) failures.push(`c:listed-once · ${app} (${path}) still names ${hits.map((h) => h.trim()).join(" | ")}`);
    }
    for (const app of ["teammates", "devteam"] as const) {
      const listings = tell.over(`c · ${app} lines listing mem.capability`, source(SOURCES[app]).split("\n").filter((line) => line.includes("mem.capability")));
      if (listings.length !== 1) failures.push(`c:listed-once · ${app} lists mem.capability on ${listings.length} lines, not one`);
    }
    if (CONTROL === "main") return { failures, evidence: "source check only" };

    // a, b · per app: tell it in one session, ask in another.
    const apps = CONTROL === "double" ? APPS.filter((app) => app.name === "kitchen-sink") : APPS;
    for (const app of apps) {
      const told = app.turn(TELL, `${app.name}-tell-${WORD}`);
      if (!told.success) failures.push(`a:recalled · ${app.name}: the first session failed`);
      if (told.tools.some((tool) => tool.startsWith("rules/"))) {
        failures.push(`a:recalled · ${app.name}: the first session filed a standing rule (${told.tools.join(", ")}), which would carry the word without memory`);
      }
      // Under no-capture the observer runs zero times by design; leg a carries that control.
      if (CONTROL !== "no-capture") {
        tell.over(`b · ${app.name} memory/observe runs in session 1`, Array.from({ length: told.observed }));
        if (told.observed !== 1) failures.push(`b:once · ${app.name}: the memory observer ran ${told.observed} times for one answer`);
      }
      if (CONTROL === "double") {
        evidence.push(`${app.name}: observer ran ${told.observed}×`);
        continue;
      }
      const asked = app.turn(ASK, `${app.name}-ask-${WORD}`);
      tell.over(`a · ${app.name} session 2 answer`, [asked.answer].filter((text) => text.trim().length > 0));
      if (!asked.answer.toLowerCase().includes(WORD.toLowerCase())) {
        failures.push(`a:recalled · ${app.name}: session 2 answered ${JSON.stringify(asked.answer.slice(0, 200))}, without "${WORD}"`);
      } else {
        evidence.push(`${app.name}: recalled "${WORD}", observer ran ${told.observed}× in session 1`);
      }
    }
    if (CONTROL !== "") return { failures, evidence: evidence.join("; ") };

    // d · the lab's agent and coordinator sessions are titled after turn one.
    const data = join(SCRATCH, "lab-data");
    for (const [kind, flow, worker] of [["agent", "agent", "desk.researcher"], ["coordinator", "coordinator", "desk.lead"]] as const) {
      const session = `lab-${kind}-${WORD}`;
      run(LAB, flow, "respond", { message: "What is a good name for a pet goldfish? One line." }, session, {
        args: ["--seed-session", JSON.stringify({ workerId: worker })],
        env: { CLAUDE_CODE_STYLE_DATA: data, CLAUDE_CODE_STYLE_MODEL: "openai/gpt-6-luna" }
      });
      const adapter = sqliteStores({ filename: join(data, "lab.db") });
      try {
        const stores = await adapter.resolve(["primary"]);
        const record = (await stores.session!.get(session)) as { title?: string } | null;
        const title = record?.title ?? "";
        tell.over(`d · lab ${kind} session title`, [title].filter((t) => t.length > 0));
        if (title.length === 0) failures.push(`d:titled · the lab's ${kind} session has no title after its first turn`);
        else evidence.push(`lab ${kind} titled "${title}"`);
      } finally {
        adapter.dispose?.();
      }
    }
    return { failures, evidence: evidence.join("; ") };
  } finally {
    unplant();
  }
});
