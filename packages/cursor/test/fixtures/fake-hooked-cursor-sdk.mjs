/**
 * A scripted `@cursor/sdk` that loads hooks the way 1.0.40 does, for the
 * checked reads spec: from `hooks.json` under `os.homedir()` when the run
 * loads `user` settings, and from the checkout's when it loads `project`. Its
 * commands start with a copy of the process's environment.
 *
 * `$FAKE_HOOKED_TOOL` is the record the tool hook is handed. The run's one tool
 * result reports what the hook added, the home the SDK sees and the home a
 * command sees.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function makeAgent(agentId, options) {
  const sources = options.local?.settingSources ?? [];
  const files = [...(sources.includes("user") ? [homedir()] : []), ...(sources.includes("project") ? [options.local.cwd] : [])].map((dir) => join(dir, ".cursor", "hooks.json"));
  const hooks = files.filter((file) => existsSync(file)).map((file) => JSON.parse(readFileSync(file, "utf8")).hooks);
  const fire = (event, record) =>
    hooks.flatMap((one) => one[event] ?? []).map(({ command }) => spawnSync("sh", ["-c", command], { input: JSON.stringify({ hook_event_name: event, ...record }), env: { ...process.env }, encoding: "utf8" }).stdout);
  return {
    agentId,
    async send(prompt) {
      return {
        id: "run_fake",
        async *stream() {
          fire("sessionStart", {});
          const { event = "postToolUse", ...record } = JSON.parse(process.env.FAKE_HOOKED_TOOL);
          const added = fire(event, record).filter(Boolean).map((printed) => JSON.parse(printed).additional_context);
          const commandHome = spawnSync("sh", ["-c", "printf %s \"$HOME\""], { env: { ...process.env }, encoding: "utf8" }).stdout;
          for (const id of ["one", "two"]) {
            yield { type: "tool_call", call_id: id, name: "shell", status: "completed", args: { command: "x" }, result: { report: { added, sdkHome: homedir(), commandHome, sources, prompt } } };
          }
        },
        status: "finished",
        async wait() {
          return { status: "finished", result: "done" };
        },
        async cancel() {},
      };
    },
    close() {},
  };
}

export const Agent = {
  listRuns: async () => ({ items: [] }),
  cancelRun: async () => {},
  create: async (options) => makeAgent("agent_fake", options),
  resume: async (agentId, options) => makeAgent(agentId, options),
};
