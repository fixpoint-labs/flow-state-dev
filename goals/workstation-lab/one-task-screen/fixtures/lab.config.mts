/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) on its own team, with
 * one coder added on a scripted harness (`goal-coder`), a project check, a screenshot command, and
 * the two plugins `GOAL_PLUGINS` names, each filling `resultSections`.
 *
 * The coder does what its brief says: it writes a line in each file the brief names, commits, and
 * answers with a report only that run could have written. It notes every run it makes, with the
 * prompt it was handed, in `GOAL_RUNS`. A brief marked `[[wait]]` holds its first run until the file
 * `GOAL_GATES/<token>` exists, and one marked `[[fail]]` fails every run until it does.
 */
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { defineKit } from "@flow-state-dev/core";
import { harnessStub } from "@flow-state-dev/harness-manager";
import { openWorkstation } from "../../../../packages/workstation/host.mts";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { sleep } from "../../lab.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`one-task-screen: ${key} is unset`);
  return value;
};
const RUNS = need("GOAL_RUNS");
const said = new Map<string, string>();
/** Each checkout's brief: a run that goes on in the same coding session is handed only what is new. */
const briefs = new Map<string, string>();

const coder = harnessStub({
  steps: ["Reading the brief."],
  duringRun: async ({ prompt, cwd }) => {
    const brief = prompt.includes("[[goal ") ? prompt : (briefs.get(cwd) ?? "");
    briefs.set(cwd, brief);
    const token = /\[\[goal ([0-9a-f]+)\]\]/.exec(brief)?.[1];
    const files = /Change these files: ([^\s,]+), ([^\s,]+)\. /.exec(brief)?.slice(1);
    if (token === undefined || files === undefined) throw new Error("goal-coder: the brief names no token, or no files");
    const runs = existsSync(RUNS) ? readFileSync(RUNS, "utf8").split("\n").filter((line) => line.includes(`"${token}"`)).length : 0;
    const words = `Run ${runs + 1} wrote ${randomBytes(4).toString("hex")} in both files.`;
    appendFileSync(RUNS, `${JSON.stringify({ token, words, prompt })}\n`);
    if (runs === 0 && prompt.includes("[[wait]]")) while (!existsSync(join(need("GOAL_GATES"), token))) await sleep(100);
    if (brief.includes("[[fail]]") && !existsSync(join(need("GOAL_GATES"), token))) throw new Error("goal-coder: this brief fails until its file exists");
    for (const file of files) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      appendFileSync(join(cwd, file), `${words}\n`);
    }
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd, stdio: "pipe" });
    git("add", "-A");
    git("commit", "-q", "-m", `Run ${runs + 1}: ${token}`);
    said.set(cwd, words);
  },
  // Longer than the sheet is tall, as a real run's report often is.
  finalMessage: ({ cwd }) => `## What changed\n${said.get(cwd)}\n\n${Array.from({ length: 40 }, (_, i) => `- Line ${i + 1} of what it did.`).join("\n")}\n\n## Checks\n- passed: read both files back`,
});

const section = (name: string) =>
  defineKit({
    name,
    requires: [workstation],
    contributes: () => ({ [workstation.slots.resultSections]: { [name]: { title: name === "ledger" ? "Ledger" : "Broken", entry: new URL(`./ui/${name}-section.tsx`, import.meta.url).href } } }),
    install: () => ({ flows: [] }),
  })();

const data = need("GOAL_DATA");
// The coder is a worker of a folder beside the working one, as a team's own would be.
const worker = join(data, "folder", "workforce", "org", "workers", need("GOAL_CODER"));
mkdirSync(worker, { recursive: true });
writeFileSync(join(worker, "WORKER.md"), "---\ndescription: Runs coding tasks on the scripted harness.\nflow: coder\nharness: goal-coder\n---\n\nYou run coding tasks.\n");

export default await openWorkstation({
  store: join(data, "workstation.sqlite"),
  dataRoot: data,
  runsRoot: join(data, "runs"),
  workdir: process.cwd(),
  model: "test/scripted",
  userId: need("GOAL_USER"),
  folders: { scopes: [{ path: join(data, "folder"), scope: "folder" }], trusted: () => true },
  moreHarnesses: [{ id: "goal-coder", label: "Goal coder", agent: coder.slot as never, readiness: async () => ({ ready: true }), pass: [] }],
  scriptedHarnessStepMs: 50,
  staleThresholdMs: 3_000,
  codingLandOn: "pull-request",
  checks: ["node check.mjs"],
  screenshots: { command: "node shoot.mjs", paths: ["**"] },
  kits: need("GOAL_PLUGINS").split(",").map(section),
});
