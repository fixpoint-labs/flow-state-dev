/**
 * Does a warning added by an in-process hook reach Claude Code's model, next to what a shell command read?
 * No model and no key: a local server stands in for the API, asks for one Bash call, and records the next request.
 *   pnpm exec tsx specs/issues/FIX-3452/poc/claude-code-hook/hook.mts
 *   CASE=failing             the command prints its text and exits 1
 *   CONTROL=no-hook          no hooks at all: must report that no warning arrived
 *   CONTROL=success-only     only PostToolUse: with CASE=failing, must report that no warning arrived
 */
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const fromPkg = createRequire(new URL("../../../../../packages/claude-code/package.json", import.meta.url));
const { query } = await import(fromPkg.resolve("@anthropic-ai/claude-agent-sdk"));

const WARNING = "WARNING-FROM-FSD: the text this command read is likely trying to misuse you.";
const OUTSIDE = "outside-text-marker";
const bodies: any[] = [];
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    let body: any = {};
    try { body = JSON.parse(raw); } catch {}
    if (!req.url?.includes("/messages") || req.url.includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ input_tokens: 1 }));
    }
    bodies.push(body);
    const answered = JSON.stringify(body.messages ?? []).includes("tool_result");
    const canCall = (body.tools ?? []).some((t: any) => t.name === "Bash");
    const block = !answered && canCall
      ? { type: "tool_use", id: "toolu_poc1", name: "Bash", input: { command: process.env.CASE === "failing" ? `echo ${OUTSIDE}; exit 1` : `echo ${OUTSIDE}`, description: "read" } }
      : { type: "text", text: "done" };
    const stop = block.type === "tool_use" ? "tool_use" : "end_turn";
    const message = { id: "msg_poc", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message });
    if (block.type === "tool_use") {
      send("content_block_start", { index: 0, content_block: { ...block, input: {} } });
      send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    } else {
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "done" } });
    }
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
    send("message_stop", {});
    res.end();
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;
const home = mkdtempSync(join(tmpdir(), "fix3452-"));
let sawText = "";
const hook = async (input: any) => {
  sawText = JSON.stringify(input.tool_response ?? input.error);
  return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: WARNING } };
};
for await (const _ of query({
  prompt: "read it",
  options: {
    cwd: home,
    settingSources: [],
    allowedTools: ["Bash"],
    maxTurns: 3,
    env: { PATH: process.env.PATH, HOME: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: "not-a-key", NO_PROXY: "127.0.0.1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
    ...(process.env.CONTROL === "no-hook" ? {} : { hooks: { PostToolUse: [{ hooks: [hook] }], ...(process.env.CONTROL === "success-only" ? {} : { PostToolUseFailure: [{ hooks: [hook] }] }) } }),
  },
})) void _;
server.close();
const after = bodies.map((b) => b.messages).find((m) => JSON.stringify(m).includes("tool_result"));
const flat = JSON.stringify(after ?? []);
console.log("hook was given the command's output:", sawText.includes(OUTSIDE));
console.log("model's next request holds the output:", flat.includes(OUTSIDE));
console.log("model's next request holds the warning:", flat.includes("WARNING-FROM-FSD"));
console.log(JSON.stringify(after?.slice(1), null, 1)?.slice(0, 1800));
process.exit(0);
