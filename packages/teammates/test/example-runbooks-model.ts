/** What the tests of the `runbooks` example plugin share: a scripted team, a runbook to run, and the plugin's actions as a page calls them. */
import type { Client } from "@flow-state-dev/client";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { say } from "./example-plugin-host";

export const SLUG = "runbooks";

export interface Script {
  /** A teammate's answer to the task it was given, or an error to fail it with. */
  step: (task: string) => string | Promise<string>;
  /** The check's answer for a result. By default it quotes the first line. */
  judge?: (asked: string) => { met: boolean; quote: string; missing: string } | Error;
  draft?: (asked: string) => unknown;
}
export interface Heard {
  readonly kind: "step" | "judge" | "draft" | "other";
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
    const kind = prompt.includes("You check one step of a process") ? "judge" : prompt.includes("You turn someone's notes") ? "draft" : tools.length > 0 && prompt.includes("of the user’s runbook") ? "step" : "other";
    heard.push({ kind, tools, prompt, model: asked });
    if (kind === "step") return say(await script.step(prompt));
    if (kind === "draft") return say(JSON.stringify(script.draft?.(prompt)));
    if (kind === "judge") {
      const result = /<result>\n([\s\S]*)\n<\/result>/.exec(prompt)?.[1] ?? "";
      const said = script.judge?.(prompt) ?? { met: true, quote: result.split("\n")[0]!, missing: "" };
      if (said instanceof Error) throw said;
      return say(JSON.stringify(said));
    }
    return say(tools.length === 0 ? '{"items":[]}' : "Noted.") as GeneratorModelResult;
  };
  const modelFor = (asked: string): GeneratorModel => ({ modelId: "scripted/team", generate: stepOn(asked), generateStep: stepOn(asked) });
  return { resolver: Object.assign(modelFor, { resolveId: (id: string) => id }), heard };
}

export const step = (id: string, title: string, owner: "Researcher" | "Writer" | null, more: Partial<{ proof: string; approval: boolean; how: string; days: number }> = {}) => ({
  id,
  title,
  how: "",
  owner: owner === null ? null : `teammates.${owner.toLowerCase()}`,
  ownerName: owner ?? "",
  proof: owner === null ? "" : "The list itself",
  approval: owner !== null,
  days: null,
  ...more,
});
export const RELEASE = {
  id: "release",
  name: "Product release",
  about: "",
  steps: [
    step("changes", "List what changed in {version}", "Researcher"),
    step("notes", "Write the notes", "Writer"),
    step("support", "Tell support", null, { proof: "A link to the message" }),
  ],
};

type Shown = Record<string, any>;
/** The plugin's actions and views, as `client`'s user. */
export function hands(client: Client) {
  const act = async (action: string, input: object): Promise<Shown> => {
    const done = await (await client.flow(SLUG).send(action, input as never, { sessionId: `test-${Math.random().toString(36).slice(2)}` })).result({ pollMs: 20 });
    if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
    return done.output as Shown;
  };
  return {
    act,
    save: (runbook: object = RELEASE, seen = 0) => act("save", { runbook, seen }),
    start: (id = "run-1", values: Record<string, string> = { version: "1.8" }) => act("start", { runbook: "release", id, name: values.version ?? "1", values, zone: "UTC" }),
    edit: (edit: object, id = "run-1") => act("edit", { id, edit }),
    run: async (id = "run-1"): Promise<Shown> => ((await client.view(viewRef(SLUG, "run"), { id } as never)).value as Shown).run as Shown,
    shelf: async (): Promise<Shown> => (await client.view(viewRef(SLUG, "shelf"), {} as never)).value as Shown,
  };
}
