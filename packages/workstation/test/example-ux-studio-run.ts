/** Running a `ux-studio` brainstorm in the real host, with a stand-in for the coding agent that draws: shared by the plugin's two test files. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, vi } from "vitest";
import { viewRef, type Client } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openPlugin } from "./example-plugin-host";

export const SLUG = "ux-studio";
export const WORKER = "ux-studio.designer";
export const CODER = "teammates.claude-code";
/** One white pixel. */
export const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
export const image = { from: "images", images: [{ name: "Orders.png", base64: PIXEL, width: 1440, height: 900 }] };

export type Idea = { id: string; title: string; effort: string; noPicture: string | null; broke: string | null };
export type Brainstorm = { id: string; title: string; screens: { id: string; copied: boolean; fresh: boolean }[]; given: { id: string; label: string }[]; chat: string | null; rounds: { key: string; works: boolean; ideas: Idea[]; failed: string | null; endedAt: number | null; task: unknown }[]; builds: { id: string }[]; chosen: string[] };
export type Answer = { one?: Brainstorm; refused?: string; file?: { title: string; goal: string; key: string }; folder?: string; build?: string };

/** The project the open plugin works in (`example-plugin-host.ts` puts it beside the home folder it sets). */
const project = () => join(dirname(process.env.HOME!), "repo");
export async function open(model?: ModelResolver) {
  const app = await openPlugin(SLUG, model === undefined ? {} : { model });
  const git = (...args: string[]) => execFileSync("git", ["-C", project(), "-c", "user.name=t", "-c", "user.email=t@example.test", ...args]);
  git("commit", "-q", "--allow-empty", "-m", "Start");
  // The scripted coder always writes this file. Left out of git, its run changes nothing, as a drawing run does.
  mkdirSync(join(project(), ".git/info"), { recursive: true });
  writeFileSync(join(project(), ".git/info/exclude"), "SCRIPTED-RUN.md\n.flow-state/\n");
  return app;
}
export const act = async (client: Client, action: string, input: Record<string, unknown>): Promise<Answer> => {
  const sent = await client.flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` });
  const done = await sent.result({ pollMs: 20 });
  expect(done.error).toBeFalsy();
  const answer = done.output as Answer;
  return answer;
};
export const read = async (client: Client, id: string) => ((await client.view(viewRef(SLUG, "one"), { id } as never)).value as { one: Brainstorm | null }).one;
/** File a set's task with the designer, as the screens do, and do the coding agent's part: leave `files` where the brief says, in the run's own checkout. */
export async function draw(client: Client, set: NonNullable<Answer["file"]>, files: (screen: string) => Record<string, string>) {
  const workforce = createWorkforceClient(client);
  const session = await workforce.ensureWorkerSession({ worker: WORKER });
  const flow = client.flow(session.flowId ?? session.flowKind);
  const sent = await flow.send("createTask_tasks", { title: set.title, goal: set.goal, assignee: CODER }, { sessionId: session.id });
  expect(((await sent.result({ pollMs: 20 })).output as { ok?: boolean }).ok).not.toBe(false);
  const brief = readFileSync(join(/Read (.+?)\/brief\.md/.exec(set.goal)![1]!, "brief.md"), "utf8");
  const out = /Write these in `([^`]+)`/.exec(brief)![1]!;
  const screen = /Screen "([^"]+)"/.exec(brief)![1]!;
  const checkout = await vi.waitFor(
    () => {
      const trees = execFileSync("git", ["-C", project(), "worktree", "list", "--porcelain"], { encoding: "utf8" }).split("\n").filter((line) => line.startsWith("worktree "));
      const newest = trees.slice(1).at(-1)?.slice("worktree ".length);
      if (newest === undefined || !existsSync(newest)) throw new Error("no checkout yet");
      return newest;
    },
    { timeout: 20_000, interval: 10 },
  );
  mkdirSync(join(checkout, out), { recursive: true });
  for (const [name, text] of Object.entries(files(screen))) writeFileSync(join(checkout, out, name), text);
  return brief;
}
export const ended = (client: Client, id: string) =>
  vi.waitFor(
    async () => {
      const one = (await read(client, id))!;
      if (one.rounds.some((round) => round.endedAt === null)) throw new Error("still drawing");
      return one;
    },
    { timeout: 40_000, interval: 100 },
  );
