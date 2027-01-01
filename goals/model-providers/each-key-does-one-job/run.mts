/**
 * model-providers › it gives each key one job (FIX-3430, part 2).
 *
 * Run, from the repository root: node --import tsx goals/model-providers/each-key-does-one-job/run.mts
 * Control: GOAL_CONTROL=leak-direct-key.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goal } from "../../lib/goal.mts";
import { stopProcessGroup } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { openSettingsSection, saveSettings } from "../../lib/workstation-screens.mts";
import { itemsOf, serveWorkstationFolder, sleep, startWorkstation, workstationFolder } from "../../workstation-lab/lab.mts";
import { standIns } from "../providers.mts";

const USER = "u_goal";
const LEAD = "teammates.chief-of-staff";
const CODER = "teammates.claude-code";
const BOARD = "tasks";
const nonce = randomUUID().slice(0, 8);

/** One key per direct account, and Claude Code's own. */
const DIRECT = { ANTHROPIC_API_KEY: `sk-ant-direct-${nonce}`, OPENAI_API_KEY: `sk-openai-${nonce}`, OPENROUTER_API_KEY: `sk-or-${nonce}`, AI_GATEWAY_API_KEY: `sk-vercel-${nonce}`, GOOGLE_GENERATIVE_AI_API_KEY: `sk-google-${nonce}` };
const HARNESS_KEY = `sk-ant-harness-${nonce}`;
/** The direct accounts' keys as they stand in `env`: the names a program was started with that hold one. */
const directIn = (env: Record<string, string>) => Object.entries(env).flatMap(([name, value]) => (Object.values(DIRECT).includes(value) ? [name] : []));

/** What a section of Settings lists: each key by its variable, in the order drawn. */
type Sections = Record<"Direct API" | "Harnesses" | "Other services", string[]>;

await goal("model-providers › it gives each key one job", { model: "stand-ins", issue: "FIX-3430" })
  .control("leak-direct-key", {
    patches: [{ module: "packages/claude-code/src/sdk/run-env.ts", from: String.raw`\{ \.\.\.rest, \[PROGRAM_KEY\]: key \}`, to: "{ ...rest, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, [PROGRAM_KEY]: key }" }],
    mustFail: ["harness:no-direct-key"],
    legs: ["harness"],
  })
  .setup(async ({ scratch, defer }) => {
    const providers = await standIns();
    defer(() => providers.close());
    providers.script((account) => ({ text: `ANSWER-${account}-${nonce}` }));
    const starts = join(scratch, "claude-starts.ndjson");
    const env: Record<string, string> = {
      ...DIRECT,
      CLAUDE_CODE_API_KEY: HARNESS_KEY,
      CLAUDE_CODE_OAUTH_TOKEN: "",
      WORKSTATION_MODEL: "anthropic/claude-sonnet-5-6",
      // Claude Code calls Anthropic itself, so it is told where the stand-in is.
      ANTHROPIC_BASE_URL: `${providers.url}/api.anthropic.com`,
      WORKSTATION_PASS: "ANTHROPIC_BASE_URL",
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
      GOAL_STAND_INS: providers.url,
      GOAL_CLAUDE_STARTS: starts,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${new URL("./in-server.mjs", import.meta.url).href}`.trim(),
    };
    const workdir = join(scratch, "workdir");
    mkdirSync(workdir);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
    git("init", "-q", "-b", "main");
    // A coding run branches from the folder's last commit.
    git("commit", "-q", "--allow-empty", "-m", "Start");
    const lab = await startWorkstation(scratch, USER, env, workdir);
    defer(() => stopProcessGroup(lab.child));
    return { providers, env, workdir, lab, starts };
  })
  .leg("harness", "Claude Code completes a run on its own key, and no direct key is in its environment", async ({ providers, env, scratch, lab, starts, check, equal, includes, over, evidence }) => {
    const fsd = createClient({ userId: USER, baseUrl: lab.origin });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: LEAD });
    const flow = session.flowId ?? session.flowKind;
    const sent = await fsd.flow(flow).send(taskActionName("createTask", BOARD), { assignee: CODER, title: "Say the word", goal: "Answer with the word. Change no file." }, { sessionId: session.id });
    await sent.wait({ timeoutMs: 60_000 });
    let said = "";
    for (const until = Date.now() + 60_000; Date.now() < until && !said.includes(nonce); await sleep(1_000)) {
      const tasks = (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value as Array<{ assignee?: string; run?: { sessionId: string } | null }>;
      const run = tasks.find((task) => task.assignee === CODER)?.run?.sessionId;
      if (run === undefined) continue;
      said = (await itemsOf(fsd, run)).filter((item) => item.type === "message" && item.role === "assistant").flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join(" ");
    }
    includes("completes", said, `ANSWER-anthropic-${nonce}`, "what the run's session says");
    const own = providers.log().filter((call) => call.key === HARNESS_KEY);
    check("own-key", own.length > 0, `no call reached Anthropic with Claude Code's own key; the keys used: ${JSON.stringify([...new Set(providers.log().map((call) => call.key))])}`);
    const envs = existsSync(starts) ? readFileSync(starts, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, string>) : [];
    over("starts of the claude program", envs);
    equal("no-direct-key", [...new Set(envs.flatMap(directIn))], [], "the variables holding a direct key, over every start of the claude program");
    equal("given-its-own", envs.filter((each) => each.ANTHROPIC_API_KEY !== HARNESS_KEY).length, 0, "starts of the claude program without its own key");

    // `pass` names a direct key: the server doesn't start, and says which name.
    for (const name of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"]) {
      const workdir = join(scratch, `pass-${name}`);
      const refused = await serveWorkstationFolder({ workdir, env: { ...workstationFolder(workdir, join(scratch, "home"), { WORKSTATION_USER: USER, ...env }), WORKSTATION_PASS: name }, port: Number(new URL(lab.origin).port) + 1, log: join(scratch, `${name}.log`) });
      if (refused.exited === undefined) stopProcessGroup(refused.child);
      check(`pass-refused:${name}`, (refused.exited ?? 0) !== 0 && refused.log().includes(name), `exited ${refused.exited}: ${refused.log().slice(-400)}`);
    }
    evidence(`${envs.length} starts of claude, each with its own key and none of ${Object.keys(DIRECT).length} direct keys; ${own.length} calls on its own key; pass refused both direct keys it named`);
  })
  .leg("settings", "the two sections are separate, and changing the order there changes who gets the next call", async ({ providers, env, scratch, workdir, lab, defer, equal, includes, evidence }) => {
    /** A message to the team's lead: its reply, and the accounts asked while it answered, by their names in the order. */
    const say = async (origin: string): Promise<{ reply: string; accounts: string[] }> => {
      const fsd = createClient({ userId: USER, baseUrl: origin });
      const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: LEAD });
      providers.script((account) => ({ text: `ANSWER-${account}-${nonce}` }));
      const sent = await fsd.flow(session.flowId ?? session.flowKind).send("respond", { message: `Say the word. ${randomUUID()}` }, { sessionId: session.id });
      await sent.wait({ timeoutMs: 60_000 });
      const reply = (await itemsOf(fsd, session.id)).filter((item) => item.type === "message" && item.role === "assistant" && item.requestId === sent.id);
      return { reply: reply.flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join(" "), accounts: [...new Set(providers.log().filter((call) => call.key !== HARNESS_KEY).map((call) => (call.account === "anthropic" || call.account === "openai" ? "direct" : call.account)))] };
    };
    const before = await say(lab.origin);
    includes("before", before.reply, `ANSWER-anthropic-${nonce}`, "the reply before the change");
    equal("before-asked", before.accounts, ["direct"], "the accounts asked before the change");

    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 1600 } })).newPage();
    await openSettingsSection(page, lab.origin, "Accounts");
    await page.getByRole("list", { name: "Order" }).waitFor({ timeout: 60_000 });
    await page.getByRole("heading", { name: "Harnesses" }).waitFor();
    const sections = Object.fromEntries(
      await Promise.all(
        (["Direct API", "Harnesses", "Other services"] as const).map(async (title) => {
          const names = page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) }).locator("p.font-mono");
          await names.first().waitFor();
          return [title, await names.allInnerTexts()];
        }),
      ),
    ) as Sections;
    equal("direct-section", [...sections["Direct API"]].sort(), Object.keys(DIRECT).sort(), "the keys under Direct API");
    equal("harness-section", [...sections.Harnesses].sort(), ["CLAUDE_CODE_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY"], "the keys under Harnesses");
    await page.screenshot({ path: join(scratch, "settings.png"), fullPage: true });

    await page.getByRole("button", { name: "Move OpenRouter up" }).click();
    await saveSettings(page);
    const file = join(workdir, ".flow-state", "settings.json");
    for (const until = Date.now() + 30_000; Date.now() < until && !(existsSync(file) && readFileSync(file, "utf8").includes("routeOrder")); ) await sleep(200);

    // The order is read at start.
    stopProcessGroup(lab.child);
    await sleep(1_000);
    const again = await startWorkstation(scratch, USER, env, workdir);
    defer(() => stopProcessGroup(again.child));
    const after = await say(again.origin);
    includes("after", after.reply, `ANSWER-openrouter-${nonce}`, "the reply after the change");
    equal("after-asked", after.accounts, ["openrouter"], "the accounts asked after the change");
    evidence(`Direct API lists ${sections["Direct API"].length} keys, Harnesses ${sections.Harnesses.length}; Anthropic answered, then OpenRouter once it was moved up`);
  })
  .run();
