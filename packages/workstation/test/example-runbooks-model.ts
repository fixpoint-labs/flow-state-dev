/** What the tests of the `runbooks` example plugin share: a scripted team, a runbook to run, and the plugin's actions as a page calls them. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Client } from "@flow-state-dev/client";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { say } from "./example-plugin-host";

/** What a page does after it changed a run. By its path at run time: the plugin's sources aren't part of this package's typecheck. */
const { moveOn } = (await import(resolve(import.meta.dirname, "../../../plugins/runbooks/ui/work.ts"))) as { moveOn: (client: Client, run: string) => Promise<{ result: () => Promise<unknown> }> };

export const SLUG = "runbooks";

export interface Script {
  /** A teammate's answer to the task it was given, or an error to fail it with. */
  step: (task: string) => string | Promise<string>;
  /** The check's answer for a result. By default it quotes the first line. */
  judge?: (asked: string) => { met: boolean; quote: string; missing: string; absent?: boolean } | Error;
  /** Who does a step that anyone may do, by worker id. */
  choose?: (asked: string) => { worker: string; why: string } | Error;
  draft?: (asked: string) => unknown;
}
export interface Heard {
  readonly kind: "step" | "judge" | "choose" | "draft" | "other";
  readonly tools: readonly string[];
  readonly prompt: string;
  /** The model it was asked of. */
  readonly model: string;
}

/** A team that answers by what it is asked, whatever the order. */
export function scriptedTeam(script: Script): { resolver: ModelResolver; heard: Heard[] } {
  const heard: Heard[] = [];
  const stepOn = (asked: string): NonNullable<GeneratorModel["generateStep"]> => async (options) => {
    const tools = (options.tools ?? []).map((tool) => tool.name).sort();
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    const kind = prompt.includes("You check one step of a process") ? "judge" : prompt.includes("You choose which teammate") ? "choose" : prompt.includes("You turn someone's notes") ? "draft" : tools.length > 0 && prompt.includes("of the user’s runbook") ? "step" : "other";
    heard.push({ kind, tools, prompt, model: asked });
    if (kind === "step") return say(await script.step(prompt));
    if (kind === "choose") {
      const said = script.choose?.(prompt) ?? { worker: "teammates.researcher", why: "It finds facts." };
      if (said instanceof Error) throw said;
      return say(JSON.stringify(said));
    }
    if (kind === "draft") return say(JSON.stringify(await script.draft?.(prompt)));
    if (kind === "judge") {
      const result = /<result>\n([\s\S]*)\n<\/result>/.exec(prompt)?.[1] ?? "";
      const said = script.judge?.(prompt) ?? { met: true, quote: result.split("\n")[0]!, missing: "" };
      if (said instanceof Error) throw said;
      return say(JSON.stringify({ absent: false, ...said }));
    }
    return say(tools.length === 0 ? '{"items":[]}' : "Noted.") as GeneratorModelResult;
  };
  const modelFor = (asked: string): GeneratorModel => ({ modelId: "scripted/team", generate: stepOn(asked), generateStep: stepOn(asked) });
  return { resolver: Object.assign(modelFor, { resolveId: (id: string) => id }), heard };
}

export const step = (id: string, title: string, owner: "Researcher" | "Writer" | "auto" | null, more: Partial<{ proof: string; approval: boolean; how: string; days: number }> = {}) => ({
  id,
  title,
  how: "",
  owner: owner === null || owner === "auto" ? owner : `teammates.${owner.toLowerCase()}`,
  ownerName: owner === null || owner === "auto" ? "" : owner,
  proof: "",
  approval: false,
  days: null,
  ...more,
});
export const RELEASE = {
  id: "release",
  name: "Product release",
  about: "",
  needs: [] as string[],
  steps: [
    step("changes", "List what changed in {version}", "Researcher"),
    step("notes", "Write the notes", "Writer"),
    step("support", "Tell support", null, { proof: "A link to the message" }),
  ],
};

/** A pull request number in, two reviews by coding agents that didn't write it, one list out. */
export const REVIEW = {
  id: "release",
  name: "Pull request review",
  about: "",
  needs: ["Pull request number"],
  steps: [
    step("author", "Find out which coding agent wrote the pull request", "auto"),
    step("first", "Review it for security, bloat and coherence", "auto", { how: "Not by the coding agent that wrote it." }),
    step("second", "Review it once more", "auto", { how: "Not by the coding agent that wrote it, nor by the first reviewer." }),
    step("list", "Put both reviews into one list", "auto"),
  ],
};
/** Give the open app's project a commit, which a coding run starts from. The scripted coder's one file is ignored, so its run changes nothing, as a review does. `changes`: it isn't, so the run leaves a commit. */
export function commitProject(changes = false): void {
  const repo = join(process.env.HOME!, "../repo");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  writeFileSync(join(repo, ".gitignore"), changes ? ".flow-state\n" : ".flow-state\nSCRIPTED-RUN.md\n");
  git("add", ".gitignore");
  git("commit", "-qm", "Start");
}

type Shown = Record<string, any>;
/** The plugin's actions and views, as `client`'s user. */
export function hands(client: Client) {
  const act = async (action: string, input: object): Promise<Shown> => {
    const done = await (await client.flow(SLUG).send(action, input as never, { sessionId: `test-${Math.random().toString(36).slice(2)}` })).result({ pollMs: 20 });
    if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
    return done.output as Shown;
  };
  /** Ask the server to take a run on, as a page does. Waits, so that nothing is under way when a test ends. */
  const goOn = async (id = "run-1") => void (await (await moveOn(client, id)).result());
  return {
    act,
    moveOn: goOn,
    save: (runbook: object = RELEASE, seen = 0) => act("save", { runbook, seen }),
    start: async (id = "run-1", values: Record<string, string> = { version: "1.8" }) => {
      const said = await act("start", { runbook: "release", id, name: Object.values(values).join(", ") || "1", values, zone: "UTC" });
      if (said.run !== undefined) await goOn(id);
      return said;
    },
    edit: async (edit: object, id = "run-1") => {
      const said = await act("edit", { id, edit });
      if (said.run?.ended === null) await goOn(id);
      return said;
    },
    run: async (id = "run-1"): Promise<Shown> => ((await client.view(viewRef(SLUG, "run"), { id } as never)).value as Shown).run as Shown,
    shelf: async (): Promise<Shown> => (await client.view(viewRef(SLUG, "shelf"), {} as never)).value as Shown,
  };
}
