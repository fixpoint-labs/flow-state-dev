/**
 * model-providers › it counts tokens for each key (FIX-3430, part 4).
 *
 * Run, from the repository root: node --import tsx goals/model-providers/each-key-shows-its-tokens/run.mts
 * Control: GOAL_CONTROL=usage-by-model.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { taskActionName } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, workerUsageView } from "@flow-state-dev/workforce/browser";
import { goal } from "../../lib/goal.mts";
import { stopProcessGroup } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { openSettingsSection } from "../../lib/workstation-screens.mts";
import { itemsOf, sleep, startWorkstation } from "../../workstation-lab/lab.mts";
import { standIns, type Call } from "../providers.mts";

const USER = "u_goal";
const LEAD = "teammates.chief-of-staff";
const CODER = "teammates.claude-code";
const ending = () => randomUUID().slice(0, 4);
const nonce = randomUUID().slice(0, 8);

/** Two keys on one provider, a gateway's, and Claude Code's own, each with an ending of its own. */
const FIRST = `sk-ant-direct-first-${ending()}`;
const SECOND = `sk-ant-direct-second-${ending()}`;
const GATEWAY = `sk-or-gateway-${ending()}`;
const HARNESS = `sk-ant-harness-${ending()}`;
const last = (key: string) => key.slice(-4);

/** What a key used: by the providers' logs, or by the app's count. */
type Totals = Record<string, { input: number; output: number }>;
const add = (totals: Totals, at: string, input: number, output: number): Totals => ({ ...totals, [at]: { input: (totals[at]?.input ?? 0) + input, output: (totals[at]?.output ?? 0) + output } });
const sum = (totals: Totals, at: string) => (totals[at]?.input ?? 0) + (totals[at]?.output ?? 0);

await goal("model-providers › it counts tokens for each key", { model: "stand-ins", issue: "FIX-3430" })
  .control("usage-by-model", {
    // A count per provider and model, whichever key paid.
    patches: [{ module: "packages/workforce/src/workers/worker-usage.ts", from: String.raw`s\.provider === add\.provider && s\.key === add\.key`, to: "s.provider === add.provider" }],
    mustFail: ["usage:counted-apart"],
    alsoRed: ["usage:equals-logs", "usage:settings:first", "usage:settings:second"],
  })
  .setup(async ({ scratch, defer }) => {
    const providers = await standIns();
    defer(() => providers.close());
    const workdir = join(scratch, "workdir");
    mkdirSync(workdir);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "Start");
    /** Workstation over the one folder, with `anthropic` as its Anthropic key. */
    const workstation = async (anthropic: string) => {
      // `undefined` leaves a name out of the server's environment; an empty value would count as set there.
      const none = Object.fromEntries(DIRECT_API_KEY_NAMES.map((name) => [name, undefined])) as unknown as Record<string, string>;
      const lab = await startWorkstation(
        scratch,
        USER,
        {
          ...none,
          ANTHROPIC_API_KEY: anthropic,
          OPENROUTER_API_KEY: GATEWAY,
          CLAUDE_CODE_API_KEY: HARNESS,
          CLAUDE_CODE_OAUTH_TOKEN: "",
          WORKSTATION_MODEL: "anthropic/claude-sonnet-5-6",
          // Claude Code calls Anthropic itself, so it is told where the stand-in is.
          ANTHROPIC_BASE_URL: `${providers.url}/api.anthropic.com`,
          WORKSTATION_PASS: "ANTHROPIC_BASE_URL",
          NO_PROXY: "127.0.0.1,localhost",
          no_proxy: "127.0.0.1,localhost",
          GOAL_STAND_INS: providers.url,
          GOAL_CLAUDE_STARTS: join(scratch, "claude-starts.ndjson"),
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${new URL("../each-key-does-one-job/in-server.mjs", import.meta.url).href}`.trim(),
        },
        workdir,
      );
      defer(() => stopProcessGroup(lab.child));
      return lab;
    };
    return { providers, workstation };
  })
  .leg("usage", "each key's tokens in Settings are what its provider logged", async ({ providers, workstation, scratch, defer, check, equal, includes, over, evidence }) => {
    let calls: Call[] = [];
    let n = 0;
    /** Answer every call from now on, each with token numbers no other call has. `spent` answers that it is out of budget. */
    const answer = (spent?: Call["account"]) => {
      calls = [...calls, ...providers.log()];
      providers.script((account) => {
        if (account === spent) return { status: 402, error: { type: "billing_error", message: "Out of budget." } };
        n += 1;
        return { text: `ANSWER-${account}-${nonce}`, used: { input: 10 + n, output: 2 * n } };
      });
    };
    const say = async (origin: string) => {
      const fsd = createClient({ userId: USER, baseUrl: origin });
      const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: LEAD });
      const sent = await fsd.flow(session.flowId ?? session.flowKind).send("respond", { message: `Say the word. ${randomUUID()}` }, { sessionId: session.id });
      await sent.wait({ timeoutMs: 60_000 });
      return (await itemsOf(fsd, session.id)).filter((item) => item.type === "message" && item.role === "assistant" && item.requestId === sent.id).flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join(" ");
    };
    /** The logs, by who was asked and with which key. Claude Code's calls stand by its own key. */
    const logged = () => [...calls, ...providers.log()].reduce<Totals>((totals, call) => (call.used === null ? totals : add(totals, `${call.key === HARNESS ? "claude-code" : call.account} ${last(call.key)}`, call.used.input, call.used.output)), {});
    const counted = async (origin: string) =>
      (await createClient({ userId: USER, baseUrl: origin }).view(workerUsageView, { days: 2 })).value.accounts.reduce<Totals>((totals, each) => add(totals, `${each.harness ?? each.provider} ${each.key}`, each.tokens.input, each.tokens.output), {});
    /** The app's count, once it is the logs' or the time is up: a request is counted as it ends. */
    const settled = async (origin: string) => {
      const sorted = (totals: Totals) => JSON.stringify(Object.entries(totals).sort());
      let count = await counted(origin);
      for (const until = Date.now() + 20_000; Date.now() < until && sorted(count) !== sorted(logged()); await sleep(500)) count = await counted(origin);
      return count;
    };

    // The first key: a reply, a reply OpenRouter gives because Anthropic is out of budget, and a coding run.
    const one = await workstation(FIRST);
    answer();
    includes("first-key", await say(one.origin), `ANSWER-anthropic-${nonce}`, "the reply on the first key");
    answer("anthropic");
    includes("gateway", await say(one.origin), `ANSWER-openrouter-${nonce}`, "the reply once Anthropic is out of budget");
    answer();
    const fsd = createClient({ userId: USER, baseUrl: one.origin });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: LEAD });
    const task = await fsd.flow(session.flowId ?? session.flowKind).send(taskActionName("createTask", "tasks"), { assignee: CODER, title: "Say the word", goal: "Answer with the word. Change no file." }, { sessionId: session.id });
    await task.wait({ timeoutMs: 60_000 });
    for (const until = Date.now() + 60_000; Date.now() < until && !(`claude-code ${last(HARNESS)}` in (await counted(one.origin))); ) await sleep(1_000);
    await settled(one.origin);

    // The same provider on another key.
    stopProcessGroup(one.child);
    await sleep(1_000);
    const two = await workstation(SECOND);
    answer();
    includes("second-key", await say(two.origin), `ANSWER-anthropic-${nonce}`, "the reply on the second key");

    const count = await settled(two.origin);
    const logs = logged();
    const [first, second] = [`anthropic ${last(FIRST)}`, `anthropic ${last(SECOND)}`];
    over("keys the providers logged tokens for", Object.keys(logs));
    check("above-zero", [first, second, `openrouter ${last(GATEWAY)}`, `claude-code ${last(HARNESS)}`].every((at) => sum(logs, at) > 0), `the providers logged ${JSON.stringify(logs)}`);
    equal("counted-apart", Object.keys(count).filter((at) => at.startsWith("anthropic ")).sort(), [first, second].sort(), "the Anthropic keys the app counted");
    equal("equals-logs", Object.fromEntries(Object.entries(count).sort()), Object.fromEntries(Object.entries(logs).sort()), "tokens per provider and key, the app's count against the providers' logs");

    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2 })).newPage();
    await openSettingsSection(page, two.origin, "Accounts");
    await page.locator("[data-key-usage]").first().waitFor({ timeout: 60_000 });
    /** What Settings says beside one key, by its variable. */
    const beside = async (name: string) => (await page.locator("li", { has: page.getByText(name, { exact: true }) }).locator("[data-key-usage]").allInnerTexts()).join(" | ");
    const drawn = { anthropic: await beside("ANTHROPIC_API_KEY"), gateway: await beside("OPENROUTER_API_KEY"), harness: await beside("CLAUDE_CODE_API_KEY") };
    includes("settings:second", drawn.anthropic, `…${last(SECOND)} · ${sum(logs, second)} tokens`, "beside the Anthropic key");
    includes("settings:first", drawn.anthropic, `…${last(FIRST)}, another key · ${sum(logs, first)} tokens`, "beside the Anthropic key");
    includes("settings:gateway", drawn.gateway, `…${last(GATEWAY)} · ${sum(logs, `openrouter ${last(GATEWAY)}`)} tokens`, "beside the OpenRouter key");
    includes("settings:harness", drawn.harness, `…${last(HARNESS)} · ${sum(logs, `claude-code ${last(HARNESS)}`)} tokens`, "beside Claude Code's key");
    const said = await page.content();
    equal("no-whole-key", [FIRST, SECOND, GATEWAY, HARNESS].filter((key) => said.includes(key)).length, 0, "whole keys on the page");
    await page.getByRole("heading", { name: "Direct API", exact: true }).evaluate((heading) => heading.scrollIntoView());
    await page.screenshot({ path: join(scratch, "settings.png") });
    evidence(`${JSON.stringify(logs)}; Settings says ${JSON.stringify(drawn)}`);
  })
  .run();
