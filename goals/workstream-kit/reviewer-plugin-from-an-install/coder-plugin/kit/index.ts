/**
 * The scripted coding agent of `reviewer-plugin-from-an-install`, a plugin of its own that
 * adds one harness and, in `workforce/`, the coder that runs on it.
 *
 * It knows nothing of the defects. Started, it writes the files its task spells out, pushes it and opens a
 * pull request with `gh pr create`, as an agent does. Woken, it reads only the text it is sent: it deletes
 * each line that text names as `path:line`, and pushes. A wake that names no line changes nothing, so a
 * second head is evidence that a review's words reached it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineKit, handler } from "@flow-state-dev/core";
import { harnessItemProvenance, harnessRunHandleSchema, harnessRunInputSchema, openHarnessToolItem, recordPullRequests, settleHarnessToolItem } from "@flow-state-dev/core/harness";
import type { Harness, HarnessFeeds } from "@flow-state-dev/core/harness";

const HARNESSES_KIT = { kitName: "harnesses", slots: { harnesses: "harnesses.harnesses" } } as const;
const ID = "goal-coder";

const coder: Harness = {
  id: ID,
  label: "Goal coder",
  readiness: async () => ({ ready: true }),
  pass: [],
  agent: (feeds: HarnessFeeds) =>
    Object.assign(
      handler({
        name: ID,
        inputSchema: harnessRunInputSchema,
        outputSchema: harnessRunHandleSchema,
        execute: async (input, ctx) => {
          recordPullRequests(ctx as never);
          const cwd = await feeds.cwd(ctx as never);
          const resumed = await feeds.resume(ctx as never);
          const spec = /\[\[goal ([A-Za-z0-9+/=]+)\]\]/.exec(input.prompt)?.[1];
          const task = spec === undefined ? undefined : (JSON.parse(Buffer.from(spec, "base64").toString("utf8")) as { token: string; repo: string; files: Array<{ path: string; lines: string[] }> });
          const session = resumed ?? `goal_coder_${task?.token}`;
          await feeds.onSession(session, ctx as never);
          const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
          const push = (message: string) => {
            git("add", "-A");
            git("commit", "-q", "-m", message);
            git("push", "-q", "origin", "HEAD");
          };

          let did = "changed nothing: it was named no line";
          if (resumed === null) {
            if (task === undefined) throw new Error("goal-coder: the task spells out no file");
            for (const { path, lines } of task.files) {
              mkdirSync(dirname(join(cwd, path)), { recursive: true });
              writeFileSync(join(cwd, path), `${lines.join("\n")}\n`);
            }
            const paths = task.files.map((file) => file.path).join(" and ");
            push(`Add ${paths}`);
            // The way an agent's shell tool runs it: the call and its output are items of the run.
            const command = `gh pr create --repo ${task.repo} --head ${git("rev-parse", "--abbrev-ref", "HEAD")} --base main --title 'goal ${task.token}' --body 'Adds ${paths}.'`;
            const items = new Map();
            const call = { provenance: harnessItemProvenance(ctx as never, ID), blockName: ID, callId: `call_${task.token}` };
            const args = JSON.stringify({ command });
            await openHarnessToolItem(ctx as never, items, { ...call, name: "Bash", arguments: args });
            const ran = spawnSync("sh", ["-c", command], { cwd, encoding: "utf8" });
            await settleHarnessToolItem(ctx as never, items, { ...call, output: `${ran.stdout}${ran.stderr}`, orphan: { name: "Bash", arguments: args } });
            did = `opened a pull request: ${ran.stdout}${ran.stderr}`;
          } else {
            const named = new Map<string, Set<number>>();
            for (const [, path, line] of input.prompt.matchAll(/`([^`\s:]+):(\d+)`/g)) named.set(path!, (named.get(path!) ?? new Set()).add(Number(line)));
            for (const [path, lines] of named) {
              if (path.split("/").includes("..") || !existsSync(join(cwd, path))) continue;
              const kept = readFileSync(join(cwd, path), "utf8").split("\n").filter((_, i) => !lines.has(i + 1));
              writeFileSync(join(cwd, path), kept.join("\n"));
            }
            if (git("status", "--porcelain", "--untracked-files=no") !== "") {
              did = `deleted ${[...named].map(([path, lines]) => `${path}:${[...lines].join(",")}`).join(" ")}`;
              push(did);
            }
          }
          console.log(`goal-coder ${resumed === null ? "started" : "woken"}: ${did}`);
          return { source: "goal/reviewer-plugin-from-an-install", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: `Goal coder ${did}.`, usage: null, cost: null };
        },
      }),
      { enforcesAccess: ["read-only", "contained", "full"] },
    ) as never,
};

export default defineKit({
  name: "goal-coder",
  requires: [HARNESSES_KIT],
  contributes: () => ({ [HARNESSES_KIT.slots.harnesses]: { [ID]: coder } }),
  install: () => ({ flows: [] }),
});
