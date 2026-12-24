/**
 * The goal's Teammates: the lab's own host (`packages/teammates/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `team-map`: a sidebar row, the sheet it
 * opens, which lists the team and its tasks, and a second sheet the first one opens.
 *
 * Asked to `[file]`, a teammate files one task on Writer; every other turn answers in one line.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { defineKit } from "@flow-state-dev/core";
import { openTeammates } from "../../../../packages/teammates/host.mts";
import { teammates } from "../../../../packages/teammates/kit.mts";
import { teammatesStore } from "../../../teammates-lab/lab.mts";

const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const teamMap = defineKit({
  name: "team-map",
  requires: [teammates],
  contributes: () => ({
    [teammates.slots.sectionItems]: { "workers/team-map": { opens: "team-map/team", entry: ui("team-item") } },
    [teammates.slots.sheets]: {
      "team-map/team": { title: "Team map", entry: ui("team-sheet") },
      "team-map/note": { title: "Note", entry: ui("note-sheet") },
    },
  }),
  install: () => ({ flows: [] }),
});

type Asked = { messages?: { role: string }[] };
function answer(block: string | undefined, o: Asked) {
  if (block === "memory/observe") return { text: JSON.stringify({ items: [] }), finishReason: "stop" };
  if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" };
  const messages = o.messages ?? [];
  const at = messages.map((message) => message.role).lastIndexOf("user");
  const filed = messages.slice(at + 1).some((message) => message.role === "tool");
  if (JSON.stringify(messages[at] ?? {}).includes("[file]") && !filed) {
    return { toolCalls: [{ toolCallId: "call_file", toolName: "createTask", args: { title: "Draft the launch note", goal: "One paragraph.", assignee: "teammates.writer" } }], finishReason: "tool-calls" };
  }
  return { text: "Done.", finishReason: "stop" };
}
const model = (modelId: string, block?: string) => ({ modelId, generate: async (o: Asked) => answer(block, o), generateStep: async (o: Asked) => answer(block, o) });

const workdir = process.cwd();
const store = teammatesStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openTeammates({
  store,
  model: "test/scripted",
  userId: process.env.TEAMMATES_USER!,
  workdir,
  runsRoot: `${dirname(store)}/runs`,
  scriptedHarnessStepMs: 200,
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  kits: [teamMap()],
});
