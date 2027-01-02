/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `team-digest`: a sidebar row and the
 * sheet it opens, which lists the team and its tasks and asks Writer for something.
 *
 * Asked to `[file]`, a teammate files one task on Writer; every other turn answers in one line.
 */
import { defineKit } from "@flow-state-dev/core";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { openFolderWorkstation, scriptedModel } from "../../../workstation-lab/folder-config.mts";

const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const teamDigest = defineKit({
  name: "team-digest",
  requires: [workstation],
  contributes: () => ({
    [workstation.slots.sectionItems]: { "workers/team-digest": { opens: "team-digest/team", entry: ui("team-item") } },
    [workstation.slots.sheets]: { "team-digest/team": { title: "Team digest", entry: ui("team-sheet") } },
  }),
  install: () => ({ flows: [] }),
});

function reply(messages: { role: string }[]) {
  const at = messages.map((message) => message.role).lastIndexOf("user");
  const filed = messages.slice(at + 1).some((message) => message.role === "tool");
  if (JSON.stringify(messages[at] ?? {}).includes("[file]") && !filed) {
    return { toolCalls: [{ toolCallId: "call_file", toolName: "createTask", args: { title: "Draft the launch note", goal: "One paragraph.", assignee: "teammates.writer" } }], finishReason: "tool-calls" };
  }
  return { text: "Done.", finishReason: "stop" };
}

export default await openFolderWorkstation({
  modelResolver: scriptedModel(reply),
  kits: [teamDigest()],
});
