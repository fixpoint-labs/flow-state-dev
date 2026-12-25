/**
 * POC (throwaway, FIX-3259): the demo's scripted model. Only the model is scripted: every tool
 * the script calls (sendMessage, createTask, readProjectSource) runs for real on the real server,
 * so the facts the team states are read from the folder's README at run time, never written here.
 *
 * The journey it plays:
 * 1. You ask Chief of Staff to gather the launch facts. It messages Researcher (replyRequested).
 * 2. Researcher reads README.md with readProjectSource and answers with the lines it found;
 *    the answer goes back to Chief of Staff, which says what came back.
 * 3. You ask for a short draft. Chief of Staff files one task for Writer (createTask).
 * 4. Writer reads README.md and answers the task with a three-line draft built from what it read;
 *    the result reaches Chief of Staff, which says it landed.
 */
import * as contractModule from "../../../../../labs/test-support/contract.ts";
import type { Script } from "../../../../../labs/test-support/contract.ts";

// `contract.ts` has no package type near it, so it can load as CommonJS: its exports then sit on the default.
const { scriptedModels } = ((contractModule as { default?: typeof contractModule }).default ?? contractModule) as typeof contractModule;

/** The lines a step of yours starts with; the run sends exactly these. */
export const ASKS = {
  facts: "Ask Researcher to gather the launch facts from the README.",
  draft: "Now get a short launch draft from Writer.",
} as const;

/** The README lines the team reads, by label: `Label: value`. */
const FACT = /(Product|Launch date|Beta teams|Price): ([^\\"\n]+)/g;

/** Each `Label: value` line in the step's messages, once each, in order. */
function factsIn(said: string): string[] {
  const seen = new Map<string, string>();
  for (const [, label, value] of said.matchAll(FACT)) if (!seen.has(label!)) seen.set(label!, value!.trim());
  return [...seen].map(([label, value]) => `${label}: ${value}`);
}

const lastUserLine = (said: string) => said.slice(said.lastIndexOf('"role":"user"'));
const who = (said: string) => /You are ([\w ]+?)[,.]/.exec(said)?.[1];

const answer: Script = ({ said }) => {
  // `step` counts every tool result in the history; this turn's step counts only those after its line.
  const step = lastUserLine(said).split('"role":"tool"').length - 1;
  if (process.env.DEMO_TRACE) console.error(`[demo-model] ${who(said)} step ${step}: ${lastUserLine(said).slice(0, 300)}`);
  const worker = who(said);
  if (worker === "Researcher" || worker === "Writer") {
    if (step === 0) return { call: { name: "readProjectSource", args: { path: "README.md", startLine: null, endLine: null } } };
    const facts = factsIn(said);
    if (worker === "Researcher") return { text: `From README.md:\n${facts.map((f) => `- ${f}`).join("\n")}` };
    const get = (label: string) => facts.find((f) => f.startsWith(label))?.split(": ")[1] ?? "?";
    return { text: `Draft:\n${get("Product")} launches on ${get("Launch date")}.\n${get("Beta teams")} teams used it in beta.\nIt costs ${get("Price")}.` };
  }
  // Chief of Staff.
  const asked = lastUserLine(said);
  if (asked.includes(ASKS.facts)) {
    return step === 0
      ? { call: { name: "sendMessage", args: { to: "teammates.researcher", text: "Please read the README and send me the launch facts.", replyRequested: true } } }
      : { text: "I asked Researcher for the launch facts. I'll pass them on when the reply lands." };
  }
  // The task's result comes back into the turn that filed it, after its line.
  const draft = /Draft:\\n([^"]+?)"/.exec(asked)?.[1];
  if (asked.includes(ASKS.draft) && draft !== undefined) return { text: `Writer's draft is in:\n\n${draft.split("\\n").join("\n")}` };
  if (asked.includes(ASKS.draft)) {
    return step === 0
      ? { call: { name: "createTask", args: { assignee: "teammates.writer", title: "Draft the launch note", goal: "Write a three-line launch note from the README's launch facts." } } }
      : { text: "I started the task Draft the launch note for Writer." };
  }
  const facts = factsIn(asked);
  if (facts.length > 0) return { text: `Researcher came back with the launch facts:\n${facts.map((f) => `- ${f}`).join("\n")}` };
  return { text: "This is a demo with scripted answers. Try one of the suggested lines." };
};

/** The resolver the demo server runs on: every worker's answer scripted, memory keeping nothing. */
export const demoModels = () =>
  scriptedModels({
    "agent-answer": answer,
    "memory/observe": () => ({ output: { items: [] } }),
  });
