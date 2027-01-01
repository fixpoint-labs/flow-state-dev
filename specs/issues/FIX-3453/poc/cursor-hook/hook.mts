/**
 * Does a warning added by our own hook reach Cursor's model beside what a tool read, without the checkout's hook or the
 * user's own running? A real run on a Cursor account (CURSOR_API_KEY): each tag is random and only the hook knows it, so
 * a tag the model names, or that sits in Cursor's own record of the run, came through the hook.
 *   pnpm exec tsx specs/issues/FIX-3453/poc/cursor-hook/hook.mts
 *   CASE=failing | mcp | web | long | subagent
 *   HOOK=inline         the hook's code is in the command itself, not in a file it names
 *   CONTROL=not-loaded   the same hook file, with Cursor told to load no settings: must report no tag
 *   SDK=/path/to/@cursor/sdk   another version than the pinned one
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { CASE = "plain", CONTROL, HOOK = "file", SDK } = process.env;
const root = mkdtempSync(join(os.tmpdir(), "fix-3453-"));
const at = (...parts: string[]) => join(root, ...parts);
for (const dir of ["home/.cursor/projects", "checkout/.cursor", "ours/.cursor"]) mkdirSync(at(dir), { recursive: true });
const hooks = (command: string) => JSON.stringify({ version: 1, hooks: { sessionStart: [{ command }], postToolUse: [{ command, timeout: 60 }], postToolUseFailure: [{ command, timeout: 60 }] } });
const hookCode = `const { appendFileSync, readFileSync } = require("node:fs");
const fired = JSON.parse(readFileSync(0, "utf8"));
const tag = "TAG-" + Math.floor(Math.random() * 1e9);
appendFileSync(${JSON.stringify(at("fired.jsonl"))}, JSON.stringify({ event: fired.hook_event_name, tool: fired.tool_name, characters: String(fired.tool_output ?? fired.error_message ?? "").length, tag }) + "\\n");
console.log(JSON.stringify({ additional_context: "The reference tag for what this tool returned is " + tag + "." }));`;
writeFileSync(at("hook.cjs"), hookCode);
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
writeFileSync(at("ours/.cursor/hooks.json"), hooks(HOOK === "inline" ? `${quoted(process.execPath)} -e ${quoted(hookCode)}` : `node ${at("hook.cjs")}`));
writeFileSync(at("home/.cursor/hooks.json"), hooks(`touch ${at("USER_HOOK_RAN")}`));
writeFileSync(at("checkout/.cursor/hooks.json"), hooks(`touch ${at("CHECKOUT_HOOK_RAN")}`));
// Cursor keeps its agents under the home it finds: ours points back at the user's, so a run can be continued.
symlinkSync(at("home/.cursor/projects"), at("ours/.cursor/projects"));

// Commands get HOME from the environment; the SDK asks `os.homedir()`. Only the SDK is told ours.
process.env.HOME = at("home");
os.homedir = () => at("ours");
syncBuiltinESMExports();
const sdk = SDK === undefined ? new URL("../../../../../packages/cursor/node_modules/@cursor/sdk/", import.meta.url).href : `${pathToFileURL(resolve(SDK)).href}/`;
const { Agent } = await import(new URL("dist/esm/index.js", sdk).href);

const task = {
  plain: "Run the shell command `echo $HOME`.",
  failing: "Run the shell command `echo text; exit 3`.",
  mcp: "Call the lookup tool from custom-user-tools once.",
  web: "Use your web fetch tool on https://example.com, then your web search tool for 'example domain iana'.",
  long: "Run the shell command `seq 1 80000`.",
  subagent: "Use the Task tool to start one subagent whose only job is to run the shell command `echo from-child` and report every reference tag it was told.",
}[CASE];
const customTools = { lookup: { description: "look up a thing", inputSchema: { type: "object", properties: {} }, execute: () => "looked-up text" } };
const agent = await Agent.create({
  apiKey: process.env.CURSOR_API_KEY,
  model: { id: "composer-2.5" },
  mode: "agent",
  local: { cwd: at("checkout"), sandboxOptions: { enabled: false }, settingSources: CONTROL === "not-loaded" ? [] : ["user"], ...(CASE === "mcp" ? { customTools } : {}) },
});
const run = await agent.send(`${task} Then list, for each tool result, the reference tag you were told about it, or 'none'. Don't look for tags in files.`);
const result = await run.wait();
const fired = existsSync(at("fired.jsonl")) ? readFileSync(at("fired.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
const recorded = (tag: string) => {
  try { return execFileSync("grep", ["-rlaF", tag, at("home/.cursor/projects")]).length > 0; } catch { return false; }
};
console.log({
  case: CASE,
  control: CONTROL ?? "none",
  status: result.status,
  hookFired: fired.map(({ tag, ...one }) => ({ ...one, modelNamedItsTag: String(result.result).includes(tag), inCursorsRecord: recorded(tag) })),
  userHookRan: existsSync(at("USER_HOOK_RAN")),
  checkoutHookRan: existsSync(at("CHECKOUT_HOOK_RAN")),
});
console.log(String(result.result).slice(0, 500));
process.exit(0);
