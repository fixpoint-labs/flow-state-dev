// FIX-3295.
/**
 * *Can hand coding to*, against the lab's own host with only the model
 * scripted: what the form saves decides what the teammate's next filing does
 * and what its prompt says it can use, in the conversation already open, and
 * a restart keeps it. The settings saved are the ones the ticks come to
 * (`settingsWithTick`), sent through the client the form saves with. Fails
 * if a tick and the server disagree in either direction, if an edited copy
 * loses a setting on its way to the turn, or if a restart forgets one.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { openWorkstation } from "../../host.mts";
import { canHandTo, settingsWithTick } from "../../src/lib/delegate-ticks";

const LEAD = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
const CODER = "teammates.codex";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A folder to run the lab on, twice when it restarts. */
function folder() {
  const data = mkdtempSync(join(tmpdir(), "workstation-ticks-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, ".gitignore"), ".flow-state/data/\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return { data, repo };
}

/** The lab's host. Every line said to a worker has it file one coding task to the coder. */
async function openHost({ data, repo }: ReturnType<typeof folder>) {
  let told = "";
  let answered = "";
  let filings = 0;
  const modelResolver = scriptedModels({
    "agent-answer": ({ said }) => {
      const messages = JSON.parse(said) as Array<{ role?: string; content?: unknown }>;
      // A coding task that ended wakes its filer with a `getTask` result. That turn isn't one the test asked for: file nothing, record nothing.
      if (JSON.stringify(messages.at(-1)).includes('"toolName":"getTask"')) return { text: "Done." };
      told = JSON.stringify(messages.filter((m) => m.role === "system"));
      // The turn's own answer to its filing; an earlier turn's is further back.
      if (messages.at(-1)?.role === "tool") {
        answered = JSON.stringify(messages.at(-1));
        return { text: "Done." };
      }
      return { call: { name: "createTask", args: { assignee: CODER, title: `Fix typo ${++filings}`, goal: `Fix typo ${filings} in the README.` } } };
    },
    "memory/observe": () => ({ output: { items: [] } }),
  }) as ModelResolver;
  const flowState = await openWorkstation({ store: join(data, "workstation.sqlite"), model: "test/scripted", userId: "you", workdir: repo, runsRoot: join(data, "runs"), scriptedHarnessStepMs: 50, modelResolver });
  let open = true;
  const close = async () => {
    if (open) await (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.();
    open = false;
  };
  cleanups.push(close);
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const client = createClient({ userId: "you", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
  const workforce = createWorkforceClient(client);
  const settingsOf = async (worker: string) => (await workforce.roster()).find((entry) => entry.id === worker)!.settings;
  /** Tell `worker` to change code: whether the coder's task was filed, what it was told, and what the filing answered. */
  const fileCoding = async (worker: string) => {
    told = answered = "";
    const session = await workforce.ensureWorkerSession({ worker });
    const turn = await client.flow(session.flowId ?? session.flowKind).send("respond", { message: "Please fix the typo." }, { sessionId: session.id });
    await turn.wait();
    // The list of who only others file with may name it; nothing else in the prompt may.
    const usable = told.replace(/filed by the workers they report to, not by you:(\\n- [^\\]*)+/, "");
    return { toldItCan: usable.includes(CODER), filed: answered.includes('"ok":true'), refused: answered.includes("unknown_assignee") };
  };
  /** Save the coder's tick on `worker`, as its form does. */
  const tick = async (worker: string, on: boolean) => {
    const settings = await settingsOf(worker);
    const change = settingsWithTick(settings, settings, CODER, on);
    await workforce.edit({ id: worker, settingsPatch: Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) });
  };
  const ticked = async (worker: string) => canHandTo(await settingsOf(worker), CODER);
  return { fileCoding, tick, ticked, reset: (worker: string) => workforce.reset(worker), close };
}

it("a tick decides what the teammate's open conversation can file, and a restart keeps it", async () => {
  const at = folder();
  const lab = await openHost(at);

  // As the team's files have it: Lead codes, Researcher doesn't.
  expect(await lab.ticked(LEAD)).toBe(true);
  expect(await lab.fileCoding(LEAD)).toMatchObject({ toldItCan: true, filed: true, refused: false });
  expect(await lab.ticked(RESEARCHER)).toBe(false);
  expect(await lab.fileCoding(RESEARCHER)).toMatchObject({ toldItCan: false, filed: false, refused: true });

  await lab.tick(LEAD, false);
  await lab.tick(RESEARCHER, true);
  const agree = async (host: typeof lab) => {
    expect(await host.ticked(LEAD)).toBe(false);
    expect(await host.fileCoding(LEAD)).toMatchObject({ toldItCan: false, filed: false, refused: true });
    expect(await host.ticked(RESEARCHER)).toBe(true);
    expect(await host.fileCoding(RESEARCHER)).toMatchObject({ toldItCan: true, filed: true, refused: false });
  };
  await agree(lab);
  await lab.close();
  const again = await openHost(at);
  await agree(again);

  // Reset puts a teammate back to its file, its ticks with it.
  await again.reset(LEAD);
  await again.reset(RESEARCHER);
  expect(await again.fileCoding(LEAD)).toMatchObject({ toldItCan: true, filed: true, refused: false });
  expect(await again.fileCoding(RESEARCHER)).toMatchObject({ toldItCan: false, filed: false, refused: true });
}, 60_000);
