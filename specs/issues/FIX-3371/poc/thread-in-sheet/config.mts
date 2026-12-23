import { appendFileSync } from "node:fs";
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { openTeammatesFolder } from "../../../packages/teammates/server/kit.ts";
const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); signal?.addEventListener("abort", () => { clearTimeout(t); r(); }); });
const lastUser = (messages: any[]) => { const m = [...messages].reverse().find((x) => x.role === "user"); return typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p: any) => p.text ?? "").join(""); };
const resolver = (modelId: string, blockName?: string) => {
  const answer = (o: any) => {
    if (!blockName?.startsWith("agent-answer")) return undefined;
    const said = JSON.stringify(o.messages), last = lastUser(o.messages);
    appendFileSync(process.env.POC_LOG!, JSON.stringify({ blockName, last: last.slice(-200), sawMain: said.includes("MAINWORD"), sawThread: said.includes("THREADWORD"), brief: JSON.stringify(o).includes("THREADBRIEF"), tools: (o.tools ?? []).map((t: any) => t.name) }) + "\n");
    return `**Heard:** ${/(MAINWORD|THREADWORD|SLOW|AFTER)[^\n"]*/.exec(last)?.[0] ?? "(none)"}\n\n- one\n- two\n\n` + "word ".repeat(last.includes("SLOW") ? 120 : 20) + "END";
  };
  return {
    modelId,
    generate: async (o: any) => ({ text: answer(o) ?? "ok", finishReason: "stop" }),
    generateStep: async (o: any) => ({ text: answer(o) ?? "ok", finishReason: "stop" }),
    async *streamStep(o: any) {
      const call = o.messages.at(-1)?.role === "tool" ? undefined : lastUser(o.messages);
      const use = call === undefined || !blockName?.startsWith("agent-answer") ? undefined
        : call.includes("HIREWORD") ? { toolName: "hire", args: { id: "poc-" + Date.now().toString(36), name: "Poc", description: "d", instructions: "Say hi." } }
        : call.includes("ASKWORD") ? { toolName: "askUser", args: { questions: [{ kind: "question", prompt: "Which week?" }] } }
        : call.includes("FILEWORD") ? { toolName: "createTask", args: { assignee: "teammates.researcher", goal: "Draft the plan POCTASK", title: "POCTASK" } }
        // The scripted stand-in for a model that follows the plugin's two briefs.
        : call.includes("PASSWORD_ON") ? { toolName: "tell", args: { to: { session: /tell \{ session: "([^"]+)"/.exec(JSON.stringify(o).replaceAll('\\', ""))?.[1] ?? "none" }, text: "From a thread: draft the plan PASSEDTASK" } }
        // The control: a conversation that is not a thread sends the same words.
        : call.includes("NOT_A_THREAD") ? { toolName: "tell", args: { to: { session: /to:(\S+)/.exec(call)![1] }, text: "From a thread: draft the plan PASSEDTASK CONTROLTELL" } }
        : call.includes("PASSEDTASK") && JSON.stringify(o).includes("MAINBRIEF") ? { toolName: "createTask", args: { assignee: "teammates.researcher", goal: "Draft the plan", title: "PASSEDTASK" } }
        : undefined;
      if (use !== undefined) {
        answer(o);
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: "c" + Date.now(), toolName: use.toolName, argsDelta: JSON.stringify(use.args) } };
        yield { type: "finish", finishReason: "tool-calls", fullResult: { toolCalls: [{ toolCallId: "c1", ...use }], finishReason: "tool-calls" } }; return;
      }
      const text = answer(o) ?? "ok"; let out = "";
      for (const w of text.split(/(?<= )/)) { if (o.signal?.aborted) return; out += w; yield { type: "text_delta", textDelta: w }; await wait(80, o.signal); }
      yield { type: "finish", finishReason: "stop", fullResult: { text: out, finishReason: "stop" } };
    },
  };
};
export default await teammatesApp(await openTeammatesFolder(), { modelResolver: resolver as never, scriptedHarnessStepMs: 200 });
