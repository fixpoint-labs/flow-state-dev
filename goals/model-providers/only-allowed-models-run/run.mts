/**
 * model-providers › it runs only allowed models (FIX-3430, part 3).
 *
 * Run, from the repository root: node --import tsx goals/model-providers/only-allowed-models-run/run.mts
 * Controls: GOAL_CONTROL=hide-only, GOAL_CONTROL=first-is-only.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { MODEL_LIST, modelKey } from "@flow-state-dev/core/models";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goal } from "../../lib/goal.mts";
import { stopProcessGroup } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { openSettingsSection, saveSettings } from "../../lib/workstation-screens.mts";
import { itemsOf, sleep, startWorkstation } from "../../workstation-lab/lab.mts";
import type { HostOptions } from "../a-spent-account-hands-the-call-on/app/host.mts";
import { turn } from "../a-spent-account-hands-the-call-on/app/turn.mts";
import { standIns, type Reply } from "../providers.mts";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const USER = "u_goal";
const LEAD = "teammates.chief-of-staff";
const RESOLVER = "packages/core/src/models/createModelResolver.ts";
const OWN_FIRST = ["direct", "openrouter", "vercel"];
const SONNET = "anthropic/claude-sonnet-5-6";
/** Turned off, asked for in the other spelling; and one nobody listed. */
const OPUS = "anthropic/claude-opus-5-6";
const OFF = dotted(OPUS);
const UNLISTED = "openai/gpt-0-unheard-of";
const ALLOW = MODEL_LIST.map(({ id }) => id).filter((id) => modelKey(id) !== modelKey(OFF));
const nonce = randomUUID().slice(0, 8);
const answered = (word: string): Reply => ({ text: `The answer is ${word}-${nonce}.` });
const spent: Reply = { status: 402, error: { type: "billing_error", message: "Out of budget." } };
const nameOf = (model: string) => model.slice(model.indexOf("/") + 1);

await goal("model-providers › it runs only allowed models", { model: "stand-ins", issue: "FIX-3430" })
  .control("hide-only", {
    // The list still shapes the pickers, and nothing checks it at the call.
    patches: [{ module: RESOLVER, from: String.raw`allowed === undefined \|\| allowed\.has\(modelKey\(modelString\)\)`, to: "true || allowed === undefined" }],
    mustFail: ["off:teammate:off:no-call"],
    alsoRed: ["teammate", "helper", "backup", "route", "plugin"].flatMap((who) => ["off", "unlisted"].flatMap((which) => [`off:${who}:${which}:no-call`, `off:${who}:${which}:refused`])),
    legs: ["off"],
  })
  .control("first-is-only", {
    patches: [{ module: "packages/core/src/models/model-list.ts", from: String.raw`return \[first, \.\.\.routeOrder\.filter\(\(name\) => name !== first\)\];`, to: "return [first];" }],
    mustFail: ["first:moves-on:nonce"],
    alsoRed: ["first:moves-on:calls"],
    legs: ["first"],
  })
  .setup(async ({ defer }) => {
    process.env.AI_GATEWAY_API_KEY = "goal";
    process.env.OPENROUTER_API_KEY = "goal";
    const providers = await standIns();
    defer(() => providers.close());
    /** Workstation over `workdir`, its provider calls sent to the stand-ins. */
    const workstation = async (scratch: string, workdir: string, env: Record<string, string>) => {
      // `undefined` leaves a name out of the server's environment; an empty value would count as set there.
      const keys = Object.fromEntries(DIRECT_API_KEY_NAMES.map((name) => [name, undefined])) as unknown as Record<string, string>;
      const lab = await startWorkstation(
        scratch,
        USER,
        { ...keys, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", GOAL_STAND_INS: providers.url, GOAL_CLAUDE_STARTS: join(scratch, "claude-starts.ndjson"), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${new URL("../each-key-does-one-job/in-server.mjs", import.meta.url).href}`.trim(), ...env },
        workdir,
      );
      defer(() => stopProcessGroup(lab.child));
      return lab;
    };
    /** A message to a teammate: everything its request left in the conversation. */
    const tell = async (origin: string, worker: string): Promise<{ reply: string; items: string }> => {
      const fsd = createClient({ userId: USER, baseUrl: origin });
      const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker });
      const sent = await fsd.flow(session.flowId ?? session.flowKind).send("respond", { message: `Say the word. ${randomUUID()}` }, { sessionId: session.id });
      await sent.wait({ timeoutMs: 60_000 }).catch(() => undefined);
      const items = (await itemsOf(fsd, session.id)).filter((item) => item.requestId === sent.id);
      return { reply: items.filter((item) => item.type === "message" && item.role === "assistant").flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join(" "), items: JSON.stringify(items) };
    };
    const settings = async (origin: string) => {
      const browser = await launchChromium();
      defer(() => browser.close());
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 2400 } })).newPage();
      await openSettingsSection(page, origin, "Models");
      await page.locator("li[data-model]").first().waitFor({ timeout: 60_000 });
      return page;
    };
    return { providers, workstation, tell, settings };
  })
  .leg("off", "a model that is off, or that nobody listed, is refused by name, with no call to it", async ({ providers, check, equal, includes, evidence }) => {
    const base = { model: SONNET, routeOrder: OWN_FIRST, allow: ALLOW, helperModel: false } satisfies HostOptions;
    for (const [which, model] of [["off", OFF], ["unlisted", UNLISTED]] as const) {
      const cases: Array<[who: string, options: HostOptions & { flow?: "plugged" }]> = [
        ["teammate", { ...base, model }],
        ["helper", { ...base, helperModel: model }],
        ["route", { ...base, model: `openrouter:${model}` }],
        ["plugin", { ...base, pluginModel: model, flow: "plugged" }],
      ];
      for (const [who, options] of cases) {
        providers.script((account) => answered(account));
        const t = await turn(options);
        equal(`${who}:${which}:no-call`, providers.calls(), [], "the calls the providers got");
        check(`${who}:${which}:refused`, !t.success && (t.error ?? "").includes(nameOf(model)) && (t.error ?? "").includes("not allowed"), `success ${t.success}, error: ${t.error}`);
      }
      // The slot is asked only once every account has failed the turn's own model.
      providers.script(() => spent);
      const t = await turn({ ...base, backupModels: [model] });
      equal(`backup:${which}:no-call`, providers.calls(), ["anthropic claude-sonnet-5-6", "openrouter anthropic/claude-sonnet-5.6", "vercel anthropic/claude-sonnet-5.6"], "the calls the providers got");
      includes(`backup:${which}:refused`, t.error, nameOf(model), "the turn's error");
    }
    evidence("a teammate, a helper, a plugin, the backup slot and an openrouter: name, each with both models: refused by name, no call to it");
  })
  .leg("first", "a model asks its own first provider, then the normal order", async ({ providers, scratch, workstation, settings, check, equal, includes, evidence }) => {
    const host = { model: SONNET, routeOrder: OWN_FIRST, allow: ALLOW, helperModel: false, routeFirst: { [dotted("anthropic/claude-sonnet-5-6")]: "openrouter" } } satisfies HostOptions;
    providers.script((account) => answered(account));
    includes("asked-first", (await turn(host)).text, `openrouter-${nonce}`, "the stored answer");
    equal("asked-first:calls", providers.calls(), ["openrouter anthropic/claude-sonnet-5.6"], "the calls the providers got");
    providers.script((account) => answered(account));
    await turn({ ...host, model: "anthropic/claude-haiku-5-5" });
    equal("others", providers.calls(), ["anthropic claude-haiku-5-5"], "another model's calls");

    providers.script((account) => (account === "openrouter" ? spent : answered(account)));
    includes("moves-on:nonce", (await turn(host)).text, `anthropic-${nonce}`, "the stored answer");
    equal("moves-on:calls", providers.calls(), ["openrouter anthropic/claude-sonnet-5.6", "anthropic claude-sonnet-5-6"], "the calls the providers got");

    providers.script((account) => (account === "openrouter" ? { status: 400, error: { code: 400, message: "messages: field required" } } : answered(account)));
    const stopped = await turn(host);
    check("stops:failed", !stopped.success, `completed with "${stopped.text}"`);
    equal("stops:one-call", providers.calls(), ["openrouter anthropic/claude-sonnet-5.6"], "the calls the providers got");

    // Out of the order, as Workstation's settings say it.
    providers.script((account) => answered(account));
    includes("left-out", (await turn({ ...host, routeOrder: ["direct", "vercel"] })).text, `anthropic-${nonce}`, "the stored answer");
    equal("left-out:calls", providers.calls(), ["anthropic claude-sonnet-5-6"], "the calls the providers got");
    const dir = join(scratch, "first");
    const workdir = join(dir, "workdir");
    mkdirSync(join(workdir, ".flow-state"), { recursive: true });
    writeFileSync(join(workdir, ".flow-state", "settings.json"), JSON.stringify({ workstation: { model: SONNET, routeOrder: ["direct"], routeFirst: { [SONNET]: "openrouter" } } }));
    const lab = await workstation(dir, workdir, { ANTHROPIC_API_KEY: "a", OPENROUTER_API_KEY: "o" });
    const page = await settings(lab.origin);
    const entry = page.locator(`li[data-model="${SONNET}"]`);
    await entry.getByText("out of the order").waitFor();
    includes("settings-say-why", await entry.innerText(), "OpenRouter is out of the order", "the model's row in Settings");
    await page.screenshot({ path: join(scratch, "first.png"), fullPage: true });
    evidence("OpenRouter answered for the one model; a 402 there went to Anthropic after one call, a 400 stopped, and out of the order it got nothing and Settings said so");
  })
  .leg("fresh", "a new install with one key has the shipped list, and one turned off there can't run", async ({ providers, scratch, workstation, tell, settings, check, equal, includes, evidence }) => {
    const dir = join(scratch, "fresh");
    const workdir = join(dir, "workdir");
    const key = { OPENROUTER_API_KEY: "o" };
    const lab = await workstation(dir, workdir, key);
    const page = await settings(lab.origin);
    const listed = await page.locator("li[data-model]").evaluateAll((entries) => entries.map((entry) => [entry.getAttribute("data-model"), (entry.querySelector("input[type=checkbox]") as HTMLInputElement).checked]));
    equal("list", listed, MODEL_LIST.map(({ id }) => [id, true]), "the models in Settings, and whether each is on");
    await page.screenshot({ path: join(scratch, "fresh.png"), fullPage: true });
    providers.script((account) => answered(account));
    includes("answers", (await tell(lab.origin, LEAD)).reply, `openrouter-${nonce}`, "the reply on a new install");
    const used = [...new Set(providers.log().map((call) => modelKey(call.model)))];
    check("answers:listed", used.length > 0 && used.every((model) => MODEL_LIST.some(({ id }) => modelKey(id) === model)), `the models called: ${used.join(", ")}`);

    // A teammate given the model while it was on, so its saved settings still name it.
    const { id: writer } = await createWorkforceClient(createClient({ userId: USER, baseUrl: lab.origin })).hire({ id: "writer", description: "Writes.", instructions: "Write.", settings: { model: OPUS } });
    includes("opus-answers", (await tell(lab.origin, writer)).reply, `openrouter-${nonce}`, "the hired teammate's reply while its model is on");
    await page.getByRole("checkbox", { name: "Claude Opus 5.6" }).click();
    await saveSettings(page);
    const file = join(workdir, ".flow-state", "settings.json");
    const saved = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
    for (const until = Date.now() + 30_000; Date.now() < until && !saved().includes("modelsOff"); ) await sleep(200);
    equal("saves-only-the-change", JSON.parse(saved() || "{}").workstation, { modelsOff: ["anthropic/claude-opus-5-6"] }, "what was saved");
    stopProcessGroup(lab.child);
    await sleep(1_000);

    // The list is read at start.
    const again = await workstation(dir, workdir, key);
    providers.script((account) => answered(account));
    const refused = await tell(again.origin, writer);
    equal("off:no-call", providers.calls().filter((call) => call.includes("opus")), [], "the calls for the model that is off");
    includes("off:refused", refused.items, "not allowed in this app", "what the conversation holds");
    evidence(`${listed.length} models listed and on, a reply on ${used.join(", ")}; a teammate on Opus answered, then was refused once Opus was turned off in the browser`);
  })
  .run();
