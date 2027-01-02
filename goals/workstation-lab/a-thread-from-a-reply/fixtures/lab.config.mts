/**
 * The goal's Workstation: the folder `fsdev dev` runs in, opened as Workstation' own config opens it, on
 * a scripted model, with each request taken as the user it names (`signedInUser`).
 *
 * A turn answers with a text drawn for the question's number, `(n)`, and the run (`GOAL_SEED`): a
 * main reply's words are therefore in nobody's message until a thread quotes them. Marks in the
 * user's line change that: `[slow]` answers for about 20 seconds, `[ask]` and `[approve]` put a
 * question to the user, `[tell <session>] <words>` tells that conversation the words and `(added by the
 * teammate)`. A message another conversation told moves it to nothing. What each worker turn was sent goes
 * to `GOAL_LOG`, one JSON line each.
 */
import { appendFileSync } from "node:fs";
import { workstationApp } from "../../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../../packages/workstation/server/kit.ts";
import { signedInUser, sleep } from "../../lab.mts";

const { GOAL_LOG: LOG = "", GOAL_SEED: SEED = "" } = process.env;

type Message = { role: string; content: string | { text?: string }[] };
type Asked = { messages: Message[]; tools?: { name: string }[]; signal?: AbortSignal };
type Step = { text: string; finishReason: "stop" } | { toolCalls: { toolCallId: string; toolName: string; args: object }[]; finishReason: "tool-calls" };

const textOf = (message: Message | undefined) => (typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => part.text ?? "").join(""));
let calls = 0;
const call = (toolName: string, args: object): Step => ({ toolCalls: [{ toolCallId: `call_${++calls}`, toolName, args }], finishReason: "tool-calls" });

function answer(block: string | undefined, asked: Asked): Step {
  if (block === "memory/observe") return { text: JSON.stringify({ items: [] }), finishReason: "stop" };
  if (block?.startsWith("agent-answer") !== true) return { text: "{}", finishReason: "stop" };
  const at = asked.messages.map((message) => message.role).lastIndexOf("user");
  const line = textOf(asked.messages[at]);
  if (asked.messages.slice(at + 1).some((message) => message.role === "tool")) return { text: `Settled ${SEED}: ${JSON.stringify(asked.messages.at(-1)).includes("Friday") ? "Friday it is." : "done."}`, finishReason: "stop" };
  appendFileSync(LOG, `${JSON.stringify({ line, sent: asked.messages.map(textOf).join("\n"), tools: (asked.tools ?? []).map((tool) => tool.name) })}\n`);
  // Only the user's own words carry marks: a quoted reply's don't.
  const own = line.split("\n").filter((each) => !each.startsWith("> ")).join("\n");
  const tell = /\[tell (\S+)\] (.+)/.exec(own);
  if (tell !== null && !line.startsWith("Message msg_")) return call("tell", { to: { session: tell[1] }, text: `${tell[2]} (added by the teammate)` });
  if (own.includes("[ask]")) return call("askUser", { questions: [{ kind: "question", prompt: "Which day?" }] });
  if (own.includes("[approve]")) return call("askUser", { questions: [{ kind: "approval", prompt: "Shall I go ahead?" }] });
  const n = /\((\d+)\)/.exec(own)?.[1] ?? "0";
  return { text: `Answer ${n}-${SEED}. **The date:** move it a week.\n\nThe price ${n}-${SEED}: keep one plan.${own.includes("[slow]") ? " and so on".repeat(100) : ""}`, finishReason: "stop" };
}

const model = (modelId: string, block?: string) => ({
  modelId,
  generate: async (asked: Asked) => answer(block, asked),
  generateStep: async (asked: Asked) => answer(block, asked),
  async *streamStep(asked: Asked) {
    const step = answer(block, asked);
    if ("text" in step) {
      for (const word of step.text.split(/(?<= )/)) {
        if (asked.signal?.aborted === true) return;
        yield { type: "text_delta", textDelta: word };
        await sleep(60);
      }
    } else for (const each of step.toolCalls) yield { type: "tool_call_delta", toolCallDelta: { toolCallId: each.toolCallId, toolName: each.toolName, argsDelta: JSON.stringify(each.args) } };
    yield { type: "finish", finishReason: step.finishReason, fullResult: step };
  },
});

export default await workstationApp(await openWorkstationFolder(), { modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never, user: signedInUser, scriptedHarnessStepMs: 200 });
