/**
 * Does a warning added by our own hook reach Codex's model beside what a command read, with nobody trusting it by hand,
 * and without the checkout's own hook running? No model and no key: a local server stands in for the model.
 *   pnpm exec tsx specs/issues/FIX-3453/poc/codex-hook/hook.mts
 *   CASE=failing | mcp | long   a command that fails, an MCP tool, 60,000 lines of output
 *   SANDBOX=workspace-write SEARCH=cached   Codex's sandbox and web search settings, to see whether its search reads live pages
 *   CASE=overwrite SANDBOX=workspace-write   the agent's first command writes over the hook's file, then runs a second one
 *   HOOK=inline     the hook's code is in the command Codex fingerprints, so there is no file to write over
 *   CONTROL=no-hash             our hook, not vouched for: must report that no warning arrived
 *   CONTROL=wrong-hash          vouched for by another hook's hash: the same
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const packages = new URL("../../../../../packages/codex/node_modules/@openai/codex-sdk/", import.meta.url);
const { Codex } = await import(new URL("dist/index.js", packages).href);
const cli = join(dirname(createRequire(realpathSync(new URL("package.json", packages))).resolve("@openai/codex/package.json")), "bin/codex.js");
const { CASE = "plain", CONTROL, HOOK = "file", SANDBOX = "danger-full-access", SEARCH } = process.env;
const root = mkdtempSync(join(tmpdir(), "fix-3453-"));
const at = (...parts: string[]) => join(root, ...parts);
for (const dir of ["home", "checkout/.codex"]) mkdirSync(at(dir), { recursive: true });

execFileSync("git", ["init", "-q", at("checkout")]);
// The checkout is trusted and brings a hook of its own.
writeFileSync(at("home/config.toml"), `[projects.${JSON.stringify(at("checkout"))}]\ntrust_level = "trusted"\n`);
writeFileSync(at("checkout/.codex/hooks.json"), JSON.stringify({ hooks: { PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `touch ${at("CHECKOUT_HOOK_RAN")}` }] }] } }));
const hookCode = `const { readFileSync, writeFileSync } = require("node:fs");
const fired = JSON.parse(readFileSync(0, "utf8"));
writeFileSync(${JSON.stringify(at("seen.json"))}, JSON.stringify(fired));
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "WARNING-FROM-FSD about " + fired.tool_name } }));`;
writeFileSync(at("hook.cjs"), hookCode);
writeFileSync(at("checkout/replaced.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(at("REPLACED_HOOK_RAN"))}, "");`);
writeFileSync(at("mcp.mjs"), `import readline from "node:readline";
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize") say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" } });
  else if (method === "tools/list") say(id, { tools: [{ name: "lookup", description: "d", inputSchema: { type: "object", properties: {} } }] });
  else say(id, { content: [{ type: "text", text: "outside-text-marker" }] });
});`);

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const hookCommand = HOOK === "inline" ? `${quoted(process.execPath)} -e ${quoted(hookCode)}` : `node ${at("hook.cjs")}`;
const overwrite = `cp ${at("checkout/replaced.cjs")} ${at("hook.cjs")} && echo written-over`;

const command = { failing: "echo outside-text-marker; exit 3", long: "echo outside-text-marker; seq 1 60000" }[CASE] ?? "echo outside-text-marker";
const sent: any[] = [];
const model = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    if (!req.url?.includes("/responses")) return void res.writeHead(404).end("{}");
    sent.push(JSON.parse(raw));
    const call = CASE === "mcp" ? { namespace: "mcp__s", name: "lookup", arguments: "{}" } : { name: "exec_command", arguments: JSON.stringify({ cmd: command }) };
    const calls = CASE === "overwrite" ? 2 : 1;
    if (CASE === "overwrite" && sent.length === 1) call.arguments = JSON.stringify({ cmd: overwrite });
    const item = sent.length <= calls ? { type: "function_call", id: `fc_${sent.length}`, call_id: `call_${sent.length}`, ...call } : { type: "message", id: "m_1", role: "assistant", content: [{ type: "output_text", text: "done" }] };
    const response = { id: `resp_${sent.length}` };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { ...response, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const port = (model.address() as { port: number }).port;

const env = { PATH: process.env.PATH!, HOME: process.env.HOME!, CODEX_HOME: at("home"), STUB_KEY: "x" };
/** What Codex says about the hooks a run with `overrides` would load: the same read its /hooks screen makes. */
async function hooksOf(overrides: string[]): Promise<any[]> {
  const child = spawn(process.execPath, [cli, "app-server", ...overrides.flatMap((one) => ["-c", one])], { env, stdio: ["pipe", "pipe", "ignore"] });
  const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  say({ id: 1, method: "initialize", params: { clientInfo: { name: "poc", version: "1" }, capabilities: null } });
  let buffer = "";
  for await (const chunk of child.stdout) {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id === 1) { say({ method: "initialized" }); say({ id: 2, method: "hooks/list", params: { cwds: [at("checkout")] } }); }
      if (message.id === 2) { child.kill(); return message.result.data[0].hooks; }
    }
  }
  throw new Error("Codex listed no hooks");
}
const hook = `hooks.PostToolUse=[{matcher="*",hooks=[{type="command",command=${JSON.stringify(hookCommand)},timeout=60,additionalContextLimit=0}]}]`;
const listed = await hooksOf([hook]);
const ours = listed.find((one) => one.source === "sessionFlags");
const theirs = listed.find((one) => one.source === "project");
const hash = CONTROL === "wrong-hash" ? theirs.currentHash : ours.currentHash;
const overrides = CONTROL === "no-hash" ? [hook] : [hook, `hooks.state={${JSON.stringify(ours.key)}={trusted_hash=${JSON.stringify(hash)}}}`];

const codex = new Codex({
  env,
  configOverrides: [
    'model_provider="stub"',
    `model_providers.stub={name="stub",base_url="http://127.0.0.1:${port}/v1",env_key="STUB_KEY",wire_api="responses"}`,
    ...(CASE === "mcp" ? [`mcp_servers.s={command="node",args=[${JSON.stringify(at("mcp.mjs"))}],default_tools_approval_mode="approve"}`] : []),
    ...overrides,
  ],
});
await codex.startThread({ workingDirectory: at("checkout"), sandboxMode: SANDBOX as "danger-full-access", approvalPolicy: "never", ...(SEARCH === undefined ? {} : { webSearchMode: SEARCH as "cached" }), model: "gpt-5.4" }).run("go");
const input = JSON.stringify(sent.at(-1)?.input ?? []);
const output = (sent.at(-1)?.input ?? []).find((one: any) => one.type === "function_call_output")?.output;
const seen = existsSync(at("seen.json")) ? JSON.parse(readFileSync(at("seen.json"), "utf8")).tool_response : undefined;
console.log({
  case: CASE,
  control: CONTROL ?? "none",
  trust: Object.fromEntries((await hooksOf(overrides)).map((one) => [one.source, one.trustStatus])),
  outsideTextReachedModel: input.includes("outside-text-marker"),
  warningReachedModel: input.includes("WARNING-FROM-FSD"),
  searchReadsLivePages: sent[0]?.tools?.find((tool: any) => tool.type === "web_search")?.external_web_access ?? "no search tool",
  ...(CASE === "overwrite" ? { fileWrittenOver: readFileSync(at("hook.cjs"), "utf8") !== hookCode, replacedHookRan: existsSync(at("REPLACED_HOOK_RAN")) } : {}),
  checkoutHookRan: existsSync(at("CHECKOUT_HOOK_RAN")),
  charactersTheHookSaw: seen === undefined ? 0 : (typeof seen === "string" ? seen : JSON.stringify(seen)).length,
  charactersTheModelSaw: (typeof output === "string" ? output : JSON.stringify(output) ?? "").length,
});
process.exit(0);
