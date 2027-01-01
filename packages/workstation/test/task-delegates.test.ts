// FIX-3583.
/**
 * A teammate the user lets hand tasks to another files a tracked one, and hears its result; one the
 * user didn't is refused, told why, and files nothing. On the lab's own host with only the model
 * scripted, and two plugin-like teams in the user's folder: Notion Assistant, whose file names no
 * delegate, and Maker. What is saved is what the tick in *Edit teammate* comes to. Fails if the tick
 * and the server disagree, if a tick for one teammate lets in another, if the result doesn't come back
 * to the conversation that asked, or if a refusal leaves out what the user can do.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import { scriptedModels } from "../../../labs/test-support/contract";
import { settingsWithTick } from "../src/lib/coder-ticks";
import { openHost, scratch } from "./scripted-host.ts";

const NOTION = "notion.assistant";
const MAKER = "artifacts.maker";
const WRITER = "teammates.writer";

const BRIEF = "The brief is saved in Artifacts.";

/** A user folder with the two teams, and a host started on it. */
function lab() {
  const s = scratch(false);
  const user = join(s.root, "home", ".flow-state");
  const fileOf = (id: string) => join(user, "workforce", "teams", id.split(".")[0]!, "workers", id.split(".")[1]!, "WORKER.md");
  for (const [id, name] of [[NOTION, "Notion Assistant"], [MAKER, "Maker"]] as const) {
    mkdirSync(dirname(fileOf(id)), { recursive: true });
    writeFileSync(fileOf(id), `---\nname: ${name}\ndescription: ${name}, from a plugin.\n---\n\nYou help.\n`);
  }
  const folders: FolderSources = { scopes: [{ path: user, scope: "user" }], trusted: () => false };
  const open = async () => {
    /** What Notion Assistant's filing answered, and each ending its conversation was woken with. */
    const filings: string[] = [];
    const heard: string[] = [];
    const modelResolver = scriptedModels({
      "agent-answer": ({ said }) => {
        if (said.includes("You are Maker")) return { text: BRIEF };
        const last = (JSON.parse(said) as Array<{ role?: string }>).at(-1)!;
        const text = JSON.stringify(last);
        if (last.role !== "tool") return { call: { name: "createTask", args: { assignee: MAKER, title: "Brief", goal: "Make a one-page brief." } } };
        (text.includes('"toolName":"getTask"') ? heard : filings).push(text);
        return { text: "Done." };
      },
      "memory/observe": () => ({ output: { items: [] } }),
    });
    const host = await openHost(s, { on: false, repository: null, reason: "no repository", remedy: "Make one." }, {}, { folders, modelResolver: modelResolver as never });
    /** Ask Notion Assistant for a document by Maker: what its filing answered. */
    const ask = async () => {
      const session = await host.workforce.ensureWorkerSession({ worker: NOTION });
      await (await host.client.flow(session.flowId ?? session.flowKind).send("respond", { message: "Have Maker make a brief." }, { sessionId: session.id })).wait();
      return filings.at(-1)!;
    };
    return { ...host, ask, heard };
  };
  return { open, remove: (id: string) => rmSync(dirname(fileOf(id)), { recursive: true }) };
}

type Host = Awaited<ReturnType<ReturnType<typeof lab>["open"]>>;

/** Tick `id` in *Edit teammate* for `worker`, and save. */
async function allow(host: Host, worker: string, id: string) {
  const { settings } = (await host.workforce.roster()).find((entry) => entry.id === worker)!;
  const change = settingsWithTick(settings, settings, id, true);
  await host.workforce.edit({ id: worker, settingsPatch: Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) });
}

/** The tasks on `worker`'s conversation, read as the page reads them. */
async function tasksOf(host: Host, worker: string) {
  const session = await host.workforce.ensureWorkerSession({ worker });
  const { value } = await host.client.view(codingBoardViewRef(), { sessionId: session.id });
  return value;
}

it("files a tracked task for the teammate the user ticked, in the conversation already open, and hears its result", async () => {
  const host = await lab().open();
  expect(await host.ask()).toContain("unknown_assignee");

  await allow(host, NOTION, MAKER);
  expect(await host.ask()).toContain('"ok":true');
  await expect.poll(() => tasksOf(host, NOTION), { timeout: 10_000 }).toEqual([expect.objectContaining({ assignee: MAKER, title: "Brief", status: "done" })]);
  // Maker's answer wakes the conversation that asked, with the task it was for.
  await expect.poll(() => host.heard.at(-1), { timeout: 10_000 }).toContain(BRIEF);
});

it("refuses a teammate the user didn't tick, files nothing, and says what the user can do", async () => {
  const host = await lab().open();
  // A tick for another teammate lets in that one alone.
  await allow(host, NOTION, WRITER);
  const refused = await host.ask();
  expect(refused).toContain("unknown_assignee");
  expect(refused).toContain("isn't one of your delegates");
  expect(refused).toContain("tell the user");
  expect(await tasksOf(host, NOTION)).toEqual([]);
});

it("says a ticked teammate is gone when its plugin was removed, and still starts", async () => {
  const at = lab();
  const before = await at.open();
  await allow(before, NOTION, MAKER);
  await (before.flowState as unknown as { dispose(): Promise<void> }).dispose();
  at.remove(MAKER);
  const host = await at.open();
  const refused = await host.ask();
  expect(refused).toMatch(/Not taking tasks now: artifacts\.maker: No worker .{0,4}artifacts\.maker.{0,4} on your roster/);
  expect(refused).not.toContain("isn't one of your delegates");
  expect(await tasksOf(host, NOTION)).toEqual([]);
});
