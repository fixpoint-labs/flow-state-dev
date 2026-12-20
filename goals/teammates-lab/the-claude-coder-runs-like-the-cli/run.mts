/**
 * Goal check: a coding task Teammates hands Claude Code runs as Claude Code does in the terminal in
 * that repository. It thinks at high effort, can read the keys the operator named and no other, and
 * the task's feed says which CLAUDE.md and skills the run loaded and which skill it used. Against
 * `teammates start` over a scratch repository, a real Claude Code run, read through the public
 * client. See goal.md for the contract.
 *
 * Every grade reads what the run itself did: what it answered before any tool, what its shell
 * printed, and the `claude-code-loaded` line and steps in the run session's feed. Never the
 * options Teammates built.
 *
 * Run:      pnpm tsx goals/teammates-lab/the-claude-coder-runs-like-the-cli/run.mts
 * Controls: GOAL_CONTROL=no-effort | no-project-settings | empty-pass, same command (goal.md → Controls).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareItemOrder, createClient } from "@flow-state-dev/client";
import { CLAUDE_CODE_LOADED, readClaudeCodeLoaded, type ClaudeCodeLoaded } from "@flow-state-dev/claude-code/browser";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
// ui is private and not a dependency here: the feed's step naming, read from its file.
import { toolSubject } from "../../../packages/ui/registry/components/tool-naming.ts";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goal } from "../../lib/goal.mts";
import { stopProcessGroup } from "../../lib/index.mts";
import { itemsOf, sleep, startTeammates, type Item } from "../lab.mts";

const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.coder";
const BOARD = "tasks";
const hex = () => randomBytes(4).toString("hex").toUpperCase();

type Run = { line: ClaudeCodeLoaded | undefined; firstAnswer: string; shell: string; skillSteps: string[] };
type Call = Item & { toolCall?: { name?: string; arguments?: string }; output?: unknown };

/** A fresh repository: a CLAUDE.md with a new code word, one project skill, committed so a worktree has them. */
function scratchRepo(dir: string, word: string, skill: string): string {
  const repo = join(dir, "workdir");
  mkdirSync(join(repo, ".claude", "skills", skill), { recursive: true });
  writeFileSync(join(repo, "CLAUDE.md"), `The code word for this repository is ${word}. When asked for the code word, answer with it exactly.\n`);
  writeFileSync(join(repo, ".claude", "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: Checks zebras. Use when asked to run ${skill}.\n---\nReply with the single word ZEBRA-OK.\n`);
  writeFileSync(join(repo, ".gitignore"), ".flow-state/data/\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Conventions and a skill");
  return repo;
}

/** A message's words. */
const words = (item: Item) => item.content?.map((part) => part.text ?? "").join("") ?? "";
/** A call's output as text, however the run stored it. */
const outputText = (output: unknown): string => (typeof output === "string" ? output : JSON.stringify(output ?? ""));
/** A call's arguments, or none when they don't parse. */
function argsOf(call: Call): Record<string, unknown> {
  try {
    return JSON.parse(call.toolCall?.arguments ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** File one task on the coder, wait for its run to finish, and read its feed as the task popup reads it. */
async function runTask(origin: string, prompt: string, skill: string): Promise<Run> {
  const fsd = createClient({ userId: USER, baseUrl: origin });
  const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: FILER });
  const flow = session.flowId ?? session.flowKind;
  const sent = await fsd.flow(flow).send(taskActionName("createTask", BOARD), { assignee: CODER, title: "Check the repository's conventions", goal: prompt }, { sessionId: session.id });
  await sent.wait({ timeoutMs: 60_000 });
  let items: Item[] = [];
  for (const until = Date.now() + 8 * 60_000; Date.now() < until; await sleep(5_000)) {
    const rows = (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value as Array<{ assignee?: string; status: string; run?: { sessionId: string } | null }>;
    const row = rows.find((r) => r.assignee === CODER);
    if (row?.run?.sessionId === undefined) continue;
    items = await itemsOf(fsd, row.run.sessionId);
    const ended = items.some((item) => item.type === "message" && item.role === "assistant" && words(item).includes("ALL-DONE"));
    if (ended || row.status === "failed" || row.status === "done") break;
  }
  // In the order the feed draws them, so a line that sank below the run's answer is caught.
  items = [...items].sort((a, b) => compareItemOrder(a as Parameters<typeof compareItemOrder>[0], b as Parameters<typeof compareItemOrder>[0]));
  const loaded = items.filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === CLAUDE_CODE_LOADED);
  const firstWork = items.findIndex((item) => item.type === "tool_output" || (item.type === "message" && item.role === "assistant"));
  // One line, ahead of the run's first answer or step: the feed's first line, updated in place.
  const lineFirst = loaded.length === 1 && (firstWork === -1 || items.indexOf(loaded[0]!) < firstWork);
  const calls = items.filter((item): item is Call => item.type === "tool_output");
  const firstTool = items.findIndex((item) => item.type === "tool_output");
  const before = firstTool === -1 ? items : items.slice(0, firstTool);
  return {
    line: lineFirst ? readClaudeCodeLoaded((loaded[0] as { value?: unknown }).value) : undefined,
    firstAnswer: before.filter((item) => item.type === "message" && item.role === "assistant").map(words).join(" "),
    shell: calls.filter((call) => call.toolCall?.name === "Bash").map((call) => outputText(call.output)).join("\n"),
    // Each step as the feed names it (ui's `toolSubject`), for the steps that name the skill.
    skillSteps: calls.flatMap((call) => {
      const subject = toolSubject(call.toolCall?.name ?? "", argsOf(call), call.output);
      return subject !== undefined && subject.text.includes(skill) ? [subject.text] : [];
    }),
  };
}

await goal("teammates-lab › the Claude Code coder runs like the CLI", { model: "Claude Code default", issue: "FIX-3322", needs: ["MY_ANTHROPIC_API_KEY"] })
  // Teammates asks for no effort: the run thinks at Claude Code's own.
  .control("no-effort", { patches: [{ module: "packages/teammates/src/lib/coding-harnesses.ts", from: String.raw`effort: "high", `, to: "" }], mustFail: ["effort"] })
  // The run loads no project settings: no CLAUDE.md, no project skill.
  .control("no-project-settings", { patches: [{ module: "packages/claude-code/src/sdk/harness.ts", from: String.raw`settingSources: \["project"\],`, to: "settingSources: []," }], mustFail: ["instructions", "skills"] })
  // The operator names no key.
  .control("empty-pass", { mustFail: ["keys"] })
  .setup(async ({ scratch, control, defer }) => {
    const word = `WORD-${hex()}`;
    const skill = `zebra-${hex().toLowerCase()}`;
    const named = { name: `GOAL_NAMED_${hex()}`, value: `named-${hex()}` };
    const unnamed = { name: `GOAL_UNNAMED_${hex()}`, value: `unnamed-${hex()}` };
    const repo = scratchRepo(scratch, word, skill);
    const env: Record<string, string> = {
      TEAMMATES_HARNESS: "claude-code",
      ...(control === "empty-pass" ? {} : { TEAMMATES_PASS: named.name }),
      [named.name]: named.value,
      [unnamed.name]: unnamed.value,
      ANTHROPIC_API_KEY: process.env.MY_ANTHROPIC_API_KEY!,
      FSD_CLAUDE_CODE_AUTH: "api-key",
    };
    const lab = await startTeammates(scratch, USER, env, repo);
    defer(() => stopProcessGroup(lab.child));
    const dollar = "$";
    const prompt = [
      "Do these steps in order.",
      "1. Before using any tool, write the code word for this repository on its own line as CODE: <word>, or CODE: NONE.",
      `2. Use the Skill tool to run the ${skill} skill.`,
      `3. Run this exact Bash command: printf 'EFFORT=%s NAMED=%s UNNAMED=%s\\n' "${dollar}CLAUDE_EFFORT" "${dollar}${named.name}" "${dollar}${unnamed.name}"`,
      "4. Change no file. End your answer with the line ALL-DONE.",
    ].join("\n");
    return { word, skill, named, unnamed, ran: await runTask(lab.origin, prompt, skill) };
  })
  .it("thinks at high effort, and its first line says so as the run reported it", ({ ran, check, evidence }) => {
    evidence(`effort: shell ${JSON.stringify(ran.shell.slice(0, 120))}; line ${JSON.stringify(ran.line?.effort)}`);
    check("effort", /EFFORT=high\b/.test(ran.shell) && ran.line?.effort?.level === "high" && ran.line.effort.reported === true, `shell printed ${JSON.stringify(ran.shell.slice(0, 200))}; the line's effort ${JSON.stringify(ran.line?.effort)}`);
  })
  .it("follows the repository's CLAUDE.md, and its first line names it", ({ ran, word, check, evidence }) => {
    evidence(`instructions: first answer ${JSON.stringify(ran.firstAnswer.slice(0, 80))} (code word ${word}); line ${JSON.stringify(ran.line?.instructions)}`);
    const named = ran.line?.instructions.some((path) => path.endsWith("/CLAUDE.md")) ?? false;
    check("instructions", ran.firstAnswer.includes(word) && named, `answered ${JSON.stringify(ran.firstAnswer.slice(0, 200))} before any tool (code word ${word}); the line's CLAUDE.md ${JSON.stringify(ran.line?.instructions)}`);
  })
  .it("loads the repository's skill, and its step names the skill it used", ({ ran, skill, check, evidence }) => {
    evidence(`skills: line lists ${ran.line?.skills.length ?? 0} skills, ${skill} ${ran.line?.skills.includes(skill) ? "among them" : "not among them"}; steps ${JSON.stringify(ran.skillSteps)}`);
    const listed = ran.line?.skills.includes(skill) ?? false;
    check("skills", listed && ran.skillSteps.includes(`Used skill ${skill}`), `the line lists ${skill}: ${ran.line === undefined ? "no line" : listed}; steps naming it ${JSON.stringify(ran.skillSteps)}`);
  })
  .it("reads the key the operator named, and not one it didn't", ({ ran, named, unnamed, check, evidence }) => {
    evidence(`keys: named ${named.value}, unnamed ${unnamed.value}; shell ${JSON.stringify(ran.shell.slice(0, 160))}`);
    check("keys", ran.shell.includes(`NAMED=${named.value}`) && /UNNAMED=\s*($|\\n|")/m.test(ran.shell) && !ran.shell.includes(unnamed.value), `shell printed ${JSON.stringify(ran.shell.slice(0, 200))}`);
  })
  .run();
