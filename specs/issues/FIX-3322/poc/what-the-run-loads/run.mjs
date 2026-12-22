// FIX-3322 POC (throwaway, not production code). Questions:
//   1. With claudeCodeHarness's own options, what effort does a run think at, and does `effort` move it?
//   2. Do SDK callback hooks (passed in the query options, not a settings file) still fire when
//      `settings.disableAllHooks` is on, and what do they name: the CLAUDE.md files, the skill used?
//   3. What does the SDK's `init` system message list (model, skills, agents, plugins)?
//
// The options below copy claudeCodeHarness() as Teammates fills it (packages/claude-code/src/sdk/harness.ts,
// packages/teammates/src/lib/coding-harnesses.ts): project settings only, every settings-file hook off,
// acceptEdits, Read/Write/Edit/Bash + Grep/Glob/Skill (+ the agent block's to-do tool), and a pass-list env.
//
// Run from a scratch folder with the SDK installed (`npm i @anthropic-ai/claude-agent-sdk`), ANTHROPIC_API_KEY set:
//   EFFORT=high node run.mjs teammates "Call the Skill tool once with skill 'no-claudish', then reply: done."
// Leave EFFORT unset to see the effort Teammates runs at today. Set REPO_ROOT to this repository's root.
import { query } from "@anthropic-ai/claude-agent-sdk";
const variant = process.argv[2] ?? "teammates";
const pass = ["PATH","HOME","USER","SHELL","TMPDIR","HTTPS_PROXY","https_proxy","HTTP_PROXY","http_proxy","NO_PROXY","no_proxy","ANTHROPIC_API_KEY","NODE_EXTRA_CA_CERTS"];
const env = Object.fromEntries(pass.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const seen = [];
const tap = (name) => async (input) => { seen.push({ hook: name, file: input.file_path, reason: input.load_reason, tool: input.tool_name, skill: input.tool_input?.skill, effort: input.effort }); return {}; };
const base = {
  cwd: process.env.REPO_ROOT ?? process.cwd(),
  systemPrompt: { type: "preset", preset: "claude_code" },
  permissionMode: "acceptEdits",
  allowedTools: ["Read","Write","Edit","Bash","Grep","Glob","Skill","TodoWrite"],
  maxTurns: 6,
  env,
  hooks: { InstructionsLoaded: [{ hooks: [tap("InstructionsLoaded")] }], PostToolUse: [{ hooks: [tap("PostToolUse")] }] },
};
const opts = variant === "teammates"
  ? { ...base, settingSources: ["project"], settings: { disableAllHooks: true }, ...(process.env.EFFORT ? { effort: process.env.EFFORT } : {}) }
  : { ...base };
for await (const m of query({ prompt: process.argv[3], options: opts })) {
  if (m.type === "system" && m.subtype === "init") console.log("INIT", JSON.stringify({ model: m.model, cwd: m.cwd, skills: m.skills?.length, skillNames: m.skills, agents: m.agents, plugins: m.plugins?.map(p=>p.name), slash: m.slash_commands?.length, perm: m.permissionMode }));
  if (m.type === "assistant") for (const b of m.message.content) if (b.type === "text") console.log("TEXT", b.text.slice(0,300));
  if (m.type === "user") for (const b of (m.message.content||[])) if (b.type === "tool_result") console.log("TOOLRESULT", JSON.stringify(b.content).slice(0,200));
  if (m.type === "result") console.log("RESULT", m.subtype, m.result);
}
console.log("HOOKS", JSON.stringify(seen, null, 0));
