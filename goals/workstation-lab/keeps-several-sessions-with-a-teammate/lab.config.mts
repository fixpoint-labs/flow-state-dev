/**
 * The lab this goal serves: the folder this process runs in, opened as `flow-state start` opens one
 * and built by the same start hook (`workstationApp`), with only the model scripted.
 *
 * - Every line the run sends carries a word of its own, `w-…`; the answer names it. What the model
 *   was handed for it is appended to `GOAL_CALLS`, one JSON line each: a session's history is graded by that.
 * - *Remember that X.*: the memory observer keeps X, without the line's word.
 * - The model that names a session answers the line's topic (`TOPICS`, else the line without its word), and
 *   nothing for a line that is only a greeting.
 * - *File T to W*: files task T on W with the teammate's own `createTask`. W's turn on it waits for
 *   the file `GOAL_GATES/T`, then asks the user a question with its own `askUser`.
 */
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ModelResolver } from "@flow-state-dev/core/types";
import * as contractModule from "../../../labs/test-support/contract.ts";
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../packages/workstation/server/kit.ts";

/** The topics of the lines the run opens a session with. */
const TOPICS: Readonly<Record<string, string>> = { "Plan the trip": "Trip Planning", "Book the berth": "Berth Booking", "Compare our rivals' prices": "Competitor Pricing" };

// `contract.ts` sits under no `type: module` package, so it loads as CommonJS: its functions are then on the default export.
const { scriptedModels, waitFor } = ((contractModule as { default?: typeof contractModule }).default ?? contractModule) as typeof contractModule;
const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`lab: ${key} is unset`);
  return value;
};
const calls = need("GOAL_CALLS");
const gates = need("GOAL_GATES");

const model = scriptedModels(
  {
    "agent-answer": async ({ said, signal }) => {
      const messages = JSON.parse(said) as { role: string }[];
      const at = messages.map((m) => m.role).lastIndexOf("user");
      const line = JSON.stringify(messages[at]);
      const acted = messages.slice(at + 1).some((m) => m.role === "tool");
      const file = /File (t-[a-z0-9]+) to ([\w.-]+\w)/.exec(line);
      // The filer's own call says the task's words too: only a turn that files nothing is on the task.
      const running = file !== null ? undefined : /Look into (t-[a-z0-9]+)\./.exec(said)?.[1];
      if (running !== undefined) {
        const question = `Which year for ${running}?`;
        if (acted || said.includes(question)) return { text: "Looked into it." };
        while (!existsSync(join(gates, running)) && signal?.aborted !== true) await waitFor(200, signal);
        return { call: { name: "askUser", args: { questions: [{ kind: "question", prompt: question }] } } };
      }
      const word = [...line.matchAll(/w-[a-z0-9]+/g)].at(-1)?.[0];
      if (!acted) appendFileSync(calls, `${JSON.stringify({ word, said })}\n`);
      if (file !== null && !acted) return { call: { name: "createTask", args: { title: file[1], goal: `Look into ${file[1]}.`, assignee: file[2] } } };
      return { text: `Heard ${word ?? "it"}.` };
    },
    "session-title:generate": ({ said }) => {
      const messages = JSON.parse(said) as { role: string; content: unknown }[];
      const lines = messages.filter((m) => m.role === "user").flatMap((m) => [...JSON.stringify(m.content).matchAll(/([A-Z][^"\\]*?)\.? w-[a-z0-9]+/g)].map((found) => found[1]!));
      const about = lines.find((line) => line !== "Hello");
      return { output: { title: about === undefined ? "" : (TOPICS[about] ?? about.replace("Remember that the boat is", "Boat")) } };
    },
    "memory/observe": ({ said }) => {
      const kept = [...said.matchAll(/Remember that ([^.]+)\./g)].at(-1)?.[1];
      return { output: { items: kept === undefined ? [] : [{ subject: "user", content: kept, importance: 0.9, durability: "permanent", category: "attribute" }] } };
    },
  },
  () => ({ text: "ok" }),
) as ModelResolver;

export default await workstationApp(await openWorkstationFolder(), { modelResolver: model, scriptedHarnessStepMs: 50 });
