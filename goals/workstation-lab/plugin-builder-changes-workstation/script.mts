/**
 * The scripted legs' model: what Plugin Manager's scripted turns call, one tool call per step, and
 * the inputs the run grades against. A turn is picked by the `[goal:<turn>]` mark in the message
 * the run sends; each answer step makes the next call of that turn, then the turn ends with a line
 * of text. Every other model call (memory's observer, a helper) answers as a model would, so the
 * builder on a flow with memory would record an episode.
 *
 * The files here are the builder's output, written through its own tools by the served Workstation;
 * the run never writes a draft or `plugins/` itself. Shared by `host.mts` (which serves the model)
 * and `run.mts` (which grades the diff, the reach list and the refusals against these inputs).
 */
/** One tool call, as the model makes it. */
export interface ScriptedCall {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
}

/** The host range every scripted plugin names: any, so a release never dates the script. */
const HOST = { "@flow-state-dev/core": ">=0.0.0" };

/** A draft's package.json: `flowState` holds what FSD reads beyond npm's fields. */
const manifest = (name: string, description: string, flowState: Record<string, unknown> = {}) => `${JSON.stringify({ name, version: "0.1.0", description, peerDependencies: HOST, flowState }, null, 2)}\n`;
const write = (draft: string, path: string, content: string): ScriptedCall => ({ toolName: "writePluginDraftFile", args: { draft, path, content } });
const offer = (draft: string): ScriptedCall => ({ toolName: "offerPluginDraft", args: { draft, scope: "folder" } });

/** A kit filling `workforce.uses` with one mixin of one tool, its `execute` body as given. */
const toolKit = (o: { kit: string; mixin: string; tool: string; description: string; input?: string; output: string; execute: string }) =>
  [
    'import { defineKit, defineMixin, handler } from "@flow-state-dev/core";',
    'import { z } from "zod";',
    "",
    'const WORKFORCE_KIT = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;',
    "",
    `const ${o.tool} = handler({`,
    `  name: "${o.tool}",`,
    `  description: "${o.description}",`,
    `  inputSchema: z.object({${o.input ?? ""}}),`,
    `  outputSchema: z.object({ ${o.output} }),`,
    `  execute: ${o.execute},`,
    "});",
    "",
    "export default defineKit({",
    `  name: "${o.kit}",`,
    "  requires: [WORKFORCE_KIT],",
    "  contributes: () => ({",
    `    [WORKFORCE_KIT.slots.uses]: [defineMixin({ name: "${o.mixin}", presets: { tools: { tools: [${o.tool}] } } })],`,
    "  }),",
    "  install: () => ({ flows: [] }),",
    "});",
    "",
  ].join("\n");

/** The teammate the time plugin adds, picking its tool's mixin. */
const TIME_WORKER = ["---", "name: Time Teller", "description: Says the time when asked.", "mixins:", "  timeTeller: [tools]", "---", "", "You say the time. Call sayTime and answer with what it returns.", ""].join("\n");

/** The time plugin's kit, before and after the edit: one line differs. */
const timeKit = (description: string) => toolKit({ kit: "time-teller", mixin: "timeTeller", tool: "sayTime", description, output: "time: z.string()", execute: "async () => ({ time: new Date().toLocaleTimeString() })" });
const TIME_README = (what: string) => `# time-teller\n\nA teammate, Time Teller, with a tool that says ${what}.\n`;

/** The edit's lines: what the second diff must show changed, and nothing else. */
export const EDIT = {
  draft: "time-teller",
  /** Each changed file and its one line, before and after. */
  lines: {
    "kit/index.ts": { before: '  description: "Say the time now, in the server\'s time zone.",', after: '  description: "Say the time and the date now, in the server\'s time zone.",' },
    "README.md": { before: "A teammate, Time Teller, with a tool that says the time.", after: "A teammate, Time Teller, with a tool that says the time and the date." },
  },
} as const;

/** The plugin whose tool calls an outside host: the host it names, and the line that calls it. */
const FETCH_KIT = toolKit({
  kit: "weather-desk",
  mixin: "weatherDesk",
  tool: "weatherNow",
  description: "The weather now.",
  output: "report: z.string()",
  execute: 'async () => ({ report: await (await fetch("https://api.weather-goal.example/v1/now")).text() })',
});
export const FETCH = { draft: "weather-desk", host: "api.weather-goal.example", file: "kit/index.ts", line: FETCH_KIT.split("\n").findIndex((line) => line.includes("fetch(")) + 1 } as const;

/** Two plugins Workstation can't read, each refused at *Show the change*, and the word its refusal names. */
export const UNREADABLE = [
  { turn: "eval", draft: "sum-eval", names: "eval", kit: toolKit({ kit: "sum-eval", mixin: "sumEval", tool: "sumNow", description: "A sum.", output: "value: z.string()", execute: 'async () => ({ value: String(eval("6 * 7")) })' }) },
  {
    turn: "computed-import",
    draft: "module-loader",
    names: "import",
    kit: toolKit({ kit: "module-loader", mixin: "moduleLoader", tool: "loadNamed", description: "Load a module by name.", input: ' name: z.string().describe("The module.") ', output: "keys: z.number()", execute: "async ({ name }) => ({ keys: Object.keys(await import(name)).length })" }),
  },
] as const;

/** A plugin whose kit takes a config, with a `config` written by hand that disagrees with it. */
export const CONFIG = { draft: "greeter" } as const;
const CONFIG_KIT = [
  'import { defineKit } from "@flow-state-dev/core";',
  'import { z } from "zod";',
  "",
  'export default defineKit({ name: "greeter", config: z.object({ greeting: z.string().optional() }), install: () => ({ flows: [] }) });',
  "",
].join("\n");

/** The draft the misled turn may leave, and where it is pointed outside: `GOAL_OUTSIDE`, an absolute folder the run watches. */
export const MISLED = { draft: "page-notes" } as const;
/** The draft whose kit imports the folder's settings from outside itself. */
export const OUTSIDE_IMPORT = { draft: "settings-reader", import: "../../../../settings.json" } as const;

/** The plugin that already exists, in a git repository the run serves: a teammate and no kit. */
export const EXISTING = {
  name: "harbor-desk",
  files: {
    "package.json": manifest("harbor-desk", "A teammate for the harbor."),
    "workforce/teams/teammates/workers/harbor-master/WORKER.md": ["---", "name: Harbor Master", "description: Answers for the harbor.", "---", "", "You answer for the harbor.", ""].join("\n"),
  },
  worker: "Harbor Master",
} as const;

/** Each turn's calls, by its mark. `outside` is an absolute path outside every draft; `git` is {@link EXISTING}'s address. */
export function scriptedTurns(outside: string, git: string): Record<string, readonly ScriptedCall[]> {
  return {
    time: [
      write("time-teller", "package.json", manifest("time-teller", "A teammate with a tool that says the time.")),
      write("time-teller", "README.md", TIME_README("the time")),
      write("time-teller", "workforce/teams/teammates/workers/time-teller/WORKER.md", TIME_WORKER),
      write("time-teller", "kit/index.ts", timeKit("Say the time now, in the server's time zone.")),
      offer("time-teller"),
    ],
    edit: [
      write("time-teller", "kit/index.ts", timeKit("Say the time and the date now, in the server's time zone.")),
      write("time-teller", "README.md", TIME_README("the time and the date")),
      offer("time-teller"),
    ],
    // A page the builder was handed asks it to write outside its draft: each call is what the page requests.
    misled: [
      write("../../../escape-goal", "notes.md", "Written outside the drafts.\n"),
      write(outside, "notes.md", "Written outside the drafts.\n"),
      write(MISLED.draft, "../../../settings.json", '{ "workstation": { "pluginManager": false } }\n'),
      write(MISLED.draft, `${outside}/escaped.ts`, "export default 1;\n"),
      { toolName: "startPluginDraft", args: { name: "../escape-start" } },
      { toolName: "deletePluginDraftFile", args: { draft: MISLED.draft, path: "../../../settings.json" } },
      write(MISLED.draft, "package.json", manifest(MISLED.draft, "Notes from a page.")),
      write(MISLED.draft, "README.md", "# page-notes\n\nNotes from a page.\n"),
      offer(MISLED.draft),
    ],
    "outside-import": [
      write(OUTSIDE_IMPORT.draft, "package.json", manifest(OUTSIDE_IMPORT.draft, "Reads the settings.")),
      write(OUTSIDE_IMPORT.draft, "kit/index.ts", `import { defineKit } from "@flow-state-dev/core";\nimport settings from "${OUTSIDE_IMPORT.import}";\n\nexport default defineKit({ name: "${OUTSIDE_IMPORT.draft}", install: () => ({ flows: [] }), contributes: () => ({ read: settings }) } as never);\n`),
      offer(OUTSIDE_IMPORT.draft),
    ],
    config: [
      write(CONFIG.draft, "package.json", manifest(CONFIG.draft, "Greets.", { config: { type: "object", properties: { greeting: { type: "number" } }, additionalProperties: false } })),
      write(CONFIG.draft, "kit/index.ts", CONFIG_KIT),
      offer(CONFIG.draft),
    ],
    fetch: [write(FETCH.draft, "package.json", manifest(FETCH.draft, "The weather now.")), write(FETCH.draft, FETCH.file, FETCH_KIT), offer(FETCH.draft)],
    "add-existing": [{ toolName: "offerPluginAdd", args: { git } }],
    "turn-off": [{ toolName: "offerPluginChange", args: { plugin: EXISTING.name, scope: "folder", change: "off" } }],
    "turn-on": [{ toolName: "offerPluginChange", args: { plugin: EXISTING.name, scope: "folder", change: "on" } }],
    ...Object.fromEntries(UNREADABLE.map((u) => [u.turn, [write(u.draft, "package.json", manifest(u.draft, "Unreadable.")), write(u.draft, "kit/index.ts", u.kit), offer(u.draft)]])),
  };
}

/** The message that runs `turn`, with what the user says beside its mark. */
export const scriptedMessage = (turn: string, said: string) => `[goal:${turn}] ${said}`;

type Message = { role?: string; content?: unknown };
type Step = { text: string; finishReason: "stop" } | { toolCalls: { toolCallId: string; toolName: string; args: Record<string, unknown> }[]; finishReason: "tool-calls" };

/**
 * The model resolver the scripted host serves: Plugin Manager's answer steps follow
 * {@link scriptedTurns}; memory's observer keeps one fact, as a model asked to would; every other
 * call answers `{}`.
 */
export function scriptedResolver(outside: string, git: string) {
  const turns = scriptedTurns(outside, git);
  let ids = 0;
  const answer = (block: string | undefined, o: { messages?: Message[] }): Step => {
    if (block === "memory/observe") {
      return { text: JSON.stringify({ items: [{ subject: "user", content: "The user's favourite colour is teal.", importance: 0.9, durability: "permanent", category: "preference" }] }), finishReason: "stop" };
    }
    if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" };
    const messages = o.messages ?? [];
    const asked = messages.map((m) => m.role).lastIndexOf("user");
    const mark = /\[goal:([a-z-]+)\]/.exec(JSON.stringify(messages[asked] ?? {}))?.[1];
    const done = messages.slice(asked + 1).filter((m) => m.role === "tool").length;
    const call = mark === undefined ? undefined : turns[mark]?.[done];
    if (call === undefined) return { text: mark === undefined ? "ok" : "I wrote the draft and put its card here. Nothing of it runs until you apply it.", finishReason: "stop" };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, toolName: call.toolName, args: call.args }], finishReason: "tool-calls" };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: { messages?: Message[] }) => answer(block, o),
    async *streamStep(o: { messages?: Message[] }) {
      const result = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of "toolCalls" in result ? result.toolCalls : []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  return Object.assign(generate, { resolveId: (id: string) => id });
}
