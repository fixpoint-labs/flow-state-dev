/**
 * The goal's Workstation: the folder `fsdev dev` runs in, opened and built as `flow-state start`
 * builds one, so the plugins are those installed in the folder. Two things are scripted:
 *
 * - the model, which answers in one line, and on a message with `[code]` files one task on the
 *   folder's coder first. What each answer was asked is noted in `GOAL_ASKED`, a line each;
 * - the Codex program behind the coder's harness, Codex's own (`codex.mjs`, which notes what it is sent).
 */
import { appendFileSync } from "node:fs";
import { codexHarness } from "@flow-state-dev/codex";
import { workstationApp } from "../../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../../packages/workstation/server/kit.ts";

const ASKED = process.env.GOAL_ASKED!;

type Asked = { messages?: { role: string; content: unknown }[] };
function answer(block: string | undefined, o: Asked) {
  if (block === "memory/observe") return { text: JSON.stringify({ items: [] }), finishReason: "stop" };
  if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" };
  const messages = o.messages ?? [];
  appendFileSync(ASKED, `${JSON.stringify({ to: "teammate", sent: messages.filter(({ role }) => role === "user") })}\n`);
  const at = messages.map(({ role }) => role).lastIndexOf("user");
  const filed = messages.slice(at + 1).some(({ role }) => role === "tool");
  if (JSON.stringify(messages[at] ?? {}).includes("[code]") && !filed) {
    return { toolCalls: [{ toolCallId: `call_${messages.length}`, toolName: "createTask", args: { title: "Do what it says", goal: "Do what the attached file says.", assignee: process.env.GOAL_CODER } }], finishReason: "tool-calls" };
  }
  return { text: "Done.", finishReason: "stop" };
}
const model = (modelId: string, block?: string) => ({ modelId, generate: async (o: Asked) => answer(block, o), generateStep: async (o: Asked) => answer(block, o) });

const codex = codexHarness({
  client: { codexPathOverride: new URL("./codex.mjs", import.meta.url).pathname },
  extraEnv: { GOAL_ASKED: ASKED },
  thread: { sandboxMode: "danger-full-access", approvalPolicy: "never" },
});

export default await workstationApp(await openWorkstationFolder(), {
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  moreHarnesses: [{ ...codex, id: "goal-coder", label: "Goal coder", readiness: async () => ({ ready: true }) }],
});
