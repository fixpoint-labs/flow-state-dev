/**
 * Plugin Manager and Plugin Builder: the built-in teammates that change Workstation by writing plugins,
 * as a draft the operator reads and applies on a card in the conversation, and add, turn on, turn
 * off or remove a plugin on another card. Two pieces:
 *
 * - the mixin `plugins`, its tools over the drafts (`plugin-drafts.ts`), in two presets:
 *   `manage` for Plugin Manager, which reads drafts and installed plugins and puts a card in the
 *   conversation: a draft's (`offerPluginDraft`, a `data` item holding `{ draft, scope }` and
 *   nothing else) a change's (`offerPluginChange`, `{ plugin, scope, change }`), or a
 *   git plugin's to add (`offerPluginAdd`, `{ change: "add", git }`), and `build` for Plugin Builder, which reads, starts, writes and deletes a draft's files in
 *   the task Plugin Manager filed for it;
 * - the `plugins` worker flow both run on: the agent's turn with this mixin and no memory, so
 *   a builder turn neither records an episode nor recalls one (a worker file can add a mixin to the
 *   `agent` flow, never drop its memory).
 *
 * No tool fetches, stages, previews, applies, turns on or off, or removes: each is the operator's press on a card,
 * through the guarded admin action, which a model's turn can't reach. No shell, git or network tool;
 * Plugin Manager's task tools are the board's, for Plugin Builder alone (its `delegates:`).
 *
 * Only the workers whose own file picks the mixin hold the tools (`holders`, read off the server's
 * session state, never the input), and only on a trusted folder: on an untrusted one, or a server
 * running from no folder, every tool refuses and says why.
 */
import { admittedRemote, checkDraft, type ListedSlot } from "@flow-state-dev/app/host";
import { defineMixin, handler, type MixinRef } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineAgentWorkerFlow, WORKER_ID_STATE_KEY, workerFlow } from "@flow-state-dev/workforce";
import { sourceReadTools } from "@flow-state-dev/projects";
import { readFolderSource, WorkspaceRefusedError } from "@flow-state-dev/workspace";
import { dirname } from "node:path";
import { packageRoot } from "./package-root.ts";
import { z } from "zod";
import { BOT_AVATAR, isAvatarPicture, MAX_AVATAR_LENGTH } from "./avatar.ts";
import { PLUGIN_CHANGE_DATA_TYPE, PLUGIN_DRAFT_DATA_TYPE } from "../src/lib/plugin-draft.ts";
import {
  deleteDraftFile,
  installedPluginFiles,
  installedPlugins,
  listDrafts,
  readDraftFile,
  readInstalledFile,
  readyDraft,
  startDraft,
  writeDraftFile,
  type PluginScope,
} from "./plugin-drafts.ts";

/** The mixin's name, as a worker file picks it: `mixins: { plugins: [manage] }`. */
export const PLUGINS_MIXIN = "plugins";
/** Plugin Builder's worker id: the built-in worker Plugin Manager files each build to, as a task. */
export const PLUGIN_BUILDER_WORKER = "teammates.plugin-builder";
/** The worker flow Plugin Manager and Plugin Builder run on, as their files name it: `flow: plugins`. */
export const PLUGINS_FLOW = "plugins";

/** The folder the tools change: where `workstation` was started, whether it is trusted, and its plugin scopes. */
export interface PluginsFolder {
  readonly workingRoot: string;
  readonly trusted: boolean;
  /** The scopes plugins install in: the user's `~/.flow-state/` and the folder's `.flow-state/`. */
  readonly scopes: readonly PluginScope[];
}

/** What {@link pluginsMixin} is built over. */
export interface PluginsOptions {
  /** The folder; absent when the server runs from none, and every tool says so. */
  readonly folder: PluginsFolder | undefined;
  /** The workers whose own file picks the mixin: the only ones that may call its tools. */
  readonly holders: readonly string[];
  /** Every slot this server's kits declare, Workstation's and its plugins'; read when a tool asks, once the server is built. */
  readonly slots: () => readonly PluginSlot[];
}

/** One slot a plugin can fill, as the slot tools list it: `listSlots`' entry, and whether a plugin's kit declares it. */
export interface PluginSlot extends ListedSlot {
  readonly plugin: boolean;
}

/** A draft card's data, as `offerPluginDraft` emits it: the draft's name (its folder under `data/.plugin-drafts/`) and its scope. */
interface PluginDraftValue {
  readonly draft: string;
  readonly scope: "user" | "folder";
}

/** The most entries a listing names: a tool's answer is recorded. */
const MAX_LISTED = 200;

const scopeSchema = z.enum(["user", "folder"]).describe('Where the plugin lands: "folder" (this folder, the default) or "user" (yours, in every folder).');
const draftSchema = z.string().min(1).max(64).describe("The draft's name, which is the plugin's: lowercase letters, digits and single hyphens.");
const pathSchema = z.string().min(1).max(500).describe("The file's path in the plugin, with / between names, such as kit/index.ts.");
const slotSchema = z.string().min(1).max(200).describe("A slot's key, as listPluginSlots names it: <kit>.<slot>, such as workstation.sections.");
const pluginSchema = z.string().min(1).max(64).describe("An installed plugin's name.");

/** One group of what a draft's code reaches, as the card lists it: `file:line what`, and how many more past the cap. */
const reachGroup = z.object({ list: z.array(z.string()), more: z.number() });

const capped = <T>(list: readonly T[]) => ({ list: list.slice(0, MAX_LISTED), more: Math.max(0, list.length - MAX_LISTED) });

/** What fills a slot, with a keyed slot's keys capped like any listing. */
const compactFilled = (filled: ListedSlot["filled"]) =>
  "keys" in filled ? { keys: filled.keys.slice(0, MAX_LISTED) } : "entries" in filled ? { entries: filled.entries } : { points: { ...filled.points } };

/** The drafts tools over `options.folder`, as the mixin `plugins`, for the workers in `options.holders`. */
export function pluginsMixin(options: PluginsOptions) {
  /** The folder, when this worker may change it. @throws Naming why not. */
  const folderFor = (ctx: BlockContext): PluginsFolder => {
    // The worker the session runs, as the server wrote it, never the tool's input (BP-031).
    const worker = ctx.session.state?.[WORKER_ID_STATE_KEY];
    if (typeof worker !== "string" || !options.holders.includes(worker)) throw new Error(`Only ${options.holders.join(" or ") || "Plugin Manager"} can write plugins; this worker can't.`);
    const folder = options.folder;
    if (folder === undefined) throw new Error("Workstation isn't running from a folder here, so there is nowhere to write a plugin. Start it with `flow-state start`.");
    if (!folder.trusted) throw new Error(`${folder.workingRoot} isn't a trusted folder, so Plugin Manager writes nothing here: a plugin runs with the operator's rights once applied. Trust it with \`flow-state init --trust\`, then restart.`);
    return folder;
  };
  const tool = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, execute: (input: z.infer<I>, folder: PluginsFolder, ctx: BlockContext) => Promise<z.infer<O>>) =>
    handler({ name, description, inputSchema, outputSchema, execute: async (input: z.infer<I>, ctx: BlockContext) => execute(input, folderFor(ctx), ctx) });

  const listDraftsTool = tool(
    "listPluginDrafts",
    "Every plugin draft you have written in this folder, and its files.",
    z.object({}),
    z.object({ drafts: z.array(z.object({ name: z.string(), files: z.array(z.string()), moreFiles: z.number() })), moreDrafts: z.number() }),
    async (_input, folder) => {
      const { list, more } = capped(await listDrafts(folder.workingRoot));
      return { drafts: list.map((draft) => ({ name: draft.name, files: draft.files.slice(0, MAX_LISTED), moreFiles: Math.max(0, draft.files.length - MAX_LISTED) })), moreDrafts: more };
    },
  );
  const startDraftTool = tool(
    "startPluginDraft",
    "Start a plugin draft: a package.json naming it, or with `from`, a copy of an installed plugin. Name the draft after the installed plugin to change that plugin in place when it is applied (any plugin, wherever it came from); give it a new name to make a separate copy.",
    z.object({ name: draftSchema, from: z.object({ plugin: pluginSchema, scope: scopeSchema }).optional().describe("An installed plugin to start from.") }),
    z.object({ name: z.string(), files: z.array(z.string()) }),
    async ({ name, from }, folder) => {
      const started = await startDraft(folder.workingRoot, folder.scopes, name, from);
      return { name: started.name, files: [...started.files].slice(0, MAX_LISTED) };
    },
  );
  const readDraftTool = tool(
    "readPluginDraftFile",
    "Read one file of a draft, by its path in the plugin.",
    z.object({ draft: draftSchema, path: pathSchema }),
    z.object({ path: z.string(), content: z.string() }),
    ({ draft, path }, folder) => readDraftFile(folder.workingRoot, draft, path),
  );
  const writeDraftTool = tool(
    "writePluginDraftFile",
    "Write one file of a draft, whole, making its folders. Only inside the draft; never a hidden file, kit/bundle.mjs (Workstation builds it), or settings, keys or trust files. package.json's name is the draft's.",
    z.object({ draft: draftSchema, path: pathSchema, content: z.string().describe("The file's whole text.") }),
    z.object({ path: z.string(), bytes: z.number(), created: z.boolean() }),
    ({ draft, path, content }, folder) => writeDraftFile(folder.workingRoot, draft, path, content),
  );
  const deleteDraftTool = tool(
    "deletePluginDraftFile",
    "Delete one file of a draft.",
    z.object({ draft: draftSchema, path: pathSchema }),
    z.object({ path: z.string(), deleted: z.literal(true) }),
    async ({ draft, path }, folder) => ({ ...(await deleteDraftFile(folder.workingRoot, draft, path)), deleted: true as const }),
  );
  const checkDraftTool = tool(
    "checkPluginDraft",
    "Run the checks Workstation runs when the operator presses Show the change: the package.json, the kit's build and the code check. It stages, shows and runs nothing. Answers ok with what the code reaches, in the card's four groups (network, machine, env, libraries), or the problem to fix, naming the file and line where it can.",
    z.object({ draft: draftSchema }),
    z.union([z.object({ ok: z.literal(true), reaches: z.object({ network: reachGroup, machine: reachGroup, env: reachGroup, libraries: reachGroup }) }), z.object({ ok: z.literal(false), problem: z.string() })]),
    async ({ draft }, folder) => {
      try {
        const reach = await checkDraft(folder.workingRoot, draft);
        // Each of the card's four groups, capped on its own, so a long one never hides another.
        const group = (findings: readonly { file: string; line: number; what: string }[]) => capped(findings.map((finding) => `${finding.file}:${finding.line} ${finding.what}`));
        return { ok: true as const, reaches: { network: group(reach.network), machine: group(reach.machine), env: group(reach.env), libraries: group(reach.libraries) } };
      } catch (error) {
        return { ok: false as const, problem: errorText(error) };
      }
    },
  );
  const listInstalledTool = tool(
    "listInstalledPlugins",
    "The plugins installed here and for you: whether each is on, and where its enable says it came from.",
    z.object({}),
    z.object({ plugins: z.array(z.object({ name: z.string(), scope: z.string(), on: z.boolean(), source: z.string().nullable() })), more: z.number() }),
    async (_input, folder) => {
      const { list, more } = capped(await installedPlugins(folder.scopes));
      return { plugins: list.map((plugin) => ({ ...plugin })), more };
    },
  );
  const listInstalledFilesTool = tool(
    "listInstalledPluginFiles",
    "An installed plugin's files, to read as examples. Hidden files and secrets are left out.",
    z.object({ plugin: pluginSchema, scope: scopeSchema }),
    z.object({ files: z.array(z.string()), more: z.number() }),
    async ({ plugin, scope }, folder) => {
      const { list, more } = capped(await installedPluginFiles(folder.scopes, scope, plugin));
      return { files: list, more };
    },
  );
  const readInstalledTool = tool(
    "readInstalledPluginFile",
    "Read one file of an installed plugin, as an example. You never change an installed plugin: a change is a draft.",
    z.object({ plugin: pluginSchema, scope: scopeSchema, path: pathSchema }),
    z.object({ path: z.string(), content: z.string() }),
    ({ plugin, scope, path }, folder) => readInstalledFile(folder.scopes, scope, plugin, path),
  );
  const filledSchema = z.union([z.object({ keys: z.array(z.string()) }), z.object({ entries: z.number() }), z.object({ points: z.record(z.number()) })]);
  const listSlotsTool = tool(
    "listPluginSlots",
    "Every slot a plugin can fill here, read off the running server: Workstation's own and those other plugins declare. Each names its key (<kit>.<slot>, what a kit's `contributes` fills; a hooks slot is filled under one of its `points` keys, such as workforce.hooks.taskSettled, never its own key), the kit that declares it and whether that is a plugin, whether it is keyed, a list or hooks, whether the page draws its fills (ui), whether it must be filled, and what fills it now. `files` is the pattern the slot also reads files by; its reader may refuse a plugin's file (workforce.code reads only the folder's own code), so fill a slot from a plugin by files only where a skill says so. readPluginSlot gives one slot's fill shape. Plan against these, never a guessed slot.",
    z.object({}),
    z.object({
      slots: z.array(z.object({ slot: z.string(), kit: z.string(), plugin: z.boolean(), kind: z.string(), ui: z.boolean(), required: z.boolean(), files: z.string().nullable(), points: z.array(z.string()).nullable(), complete: z.boolean(), filled: filledSchema })),
      more: z.number(),
    }),
    async () => {
      const { list, more } = capped(options.slots());
      return { slots: list.map(({ schema: _schema, ...rest }) => ({ ...rest, points: rest.points === null ? null : [...rest.points], filled: compactFilled(rest.filled) })), more };
    },
  );
  const readSlotTool = tool(
    "readPluginSlot",
    "One slot, as listPluginSlots lists it, with the shape one fill takes as JSON Schema (null for a hooks slot, whose fill is a block on one of its points). `complete: false` means part of a fill is code the schema reads as any value (a function, a block, a flow): read the declaring kit's source with grepWorkstationSource for what it takes.",
    z.object({ slot: slotSchema }),
    z.object({ slot: z.string(), kit: z.string(), plugin: z.boolean(), kind: z.string(), ui: z.boolean(), required: z.boolean(), files: z.string().nullable(), points: z.array(z.string()).nullable(), complete: z.boolean(), filled: filledSchema, schema: z.string().nullable() }),
    async ({ slot }) => {
      const found = options.slots().find((each) => each.slot === slot);
      if (found === undefined) throw new Error(`There is no slot ${slot} here: listPluginSlots says which there are.`);
      // The schema as JSON text: a tool's output schema can't hold an open-ended object under strict mode.
      return { ...found, points: found.points === null ? null : [...found.points], filled: compactFilled(found.filled), schema: found.schema === null ? null : JSON.stringify(found.schema) };
    },
  );
  const offerDraftTool = tool(
    "offerPluginDraft",
    "Put the draft's card in this conversation once its files are written. The operator presses Show the change on it to see the diff and what the code can reach, then Apply. It stages, shows and applies nothing itself.",
    z.object({ draft: draftSchema, scope: scopeSchema.default("folder") }),
    z.object({ draft: z.string(), scope: z.string(), offered: z.literal(true) }),
    async ({ draft, scope }, folder, ctx) => {
      await readyDraft(folder.workingRoot, draft);
      const value: PluginDraftValue = { draft, scope };
      // Data only: the card draws everything else from the guarded preview, after the operator's press.
      ctx.emit?.data(PLUGIN_DRAFT_DATA_TYPE, { ...value }, { key: `plugin-draft:${draft}`, itemVisibility: { client: true, history: false } });
      return { draft, scope, offered: true as const };
    },
  );

  const offerChangeTool = tool(
    "offerPluginChange",
    "Put a card in this conversation that turns an installed plugin on, turns it off (its files stay) or removes it (its files go). To turn one on, the operator first presses Show the change to see its files. Nothing changes until the operator presses Approve on it, which also restarts Workstation. It changes nothing itself.",
    z.object({ plugin: pluginSchema, scope: scopeSchema, change: z.enum(["on", "off", "remove"]).describe('"on" to turn it on as installed, "off" to turn it off and keep its files, "remove" to delete it.') }),
    z.object({ plugin: z.string(), scope: z.string(), change: z.string(), offered: z.literal(true) }),
    async ({ plugin, scope, change }, folder, ctx) => {
      if (!(await installedPlugins(folder.scopes)).some((installed) => installed.name === plugin && installed.scope === scope)) {
        throw new Error(`${plugin} isn't installed ${scope === "user" ? "for you" : "in this folder"}: listInstalledPlugins says what is.`);
      }
      // Data only: the card's Approve is the operator's press on the guarded admin action.
      ctx.emit?.data(PLUGIN_CHANGE_DATA_TYPE, { plugin, scope, change }, { key: `plugin-change:${scope}:${plugin}`, itemVisibility: { client: true, history: false } });
      return { plugin, scope, change, offered: true as const };
    },
  );

  const offerAddTool = tool(
    "offerPluginAdd",
    "Put a card in this conversation that adds a plugin that already exists, from its https or ssh git address, to this folder. The operator presses Show the change on it to fetch the plugin and see its files, then Approve, which also restarts Workstation. It fetches and adds nothing itself. Only an address the user gave you.",
    z.object({ git: z.string().min(1).max(2048).describe("The plugin's git address, as the user gave it: https://… or git@…, with no password or token in it.") }),
    z.object({ git: z.string(), offered: z.literal(true) }),
    async ({ git }, _folder, ctx) => {
      // The stage judges it again on the operator's press; judged here so an unusable one, or one holding a credential, gets no card.
      const judged = admittedRemote(git);
      if ("refused" in judged) throw new Error(judged.refused);
      ctx.emit?.data(PLUGIN_CHANGE_DATA_TYPE, { change: "add", git }, { key: `plugin-add:${git}`, itemVisibility: { client: true, history: false } });
      return { git, offered: true as const };
    },
  );

  const source = frameworkSourceTools();
  const reading = [listDraftsTool, readDraftTool, listInstalledTool, listInstalledFilesTool, readInstalledTool, listSlotsTool, readSlotTool, source.glob, source.read, source.grep];
  return defineMixin({
    name: PLUGINS_MIXIN,
    presets: {
      // Plugin Manager: it reads, plans and offers the cards; the build is a task for Plugin Builder.
      manage: { tools: [...reading, offerDraftTool, offerChangeTool, offerAddTool] },
      // Plugin Builder: it writes the draft in that task's session, and offers no card.
      build: { tools: [...reading, startDraftTool, writeDraftTool, deleteDraftTool, checkDraftTool] },
    },
  });
}

/**
 * The folder Workstation's own package sits in beside the flow-state-dev packages it runs on: `packages/`
 * in a checkout, `node_modules/@flow-state-dev/` in an install.
 */
const FRAMEWORK_SOURCE_ROOT = dirname(packageRoot(import.meta.url));

/**
 * Three read-only tools over that folder, so the builder learns how Workstation and its packages work
 * from their code rather than asking another teammate. They read any worker's turn the same: the
 * code is the operator's install, holds no secret of theirs, and nothing here writes.
 */
function frameworkSourceTools() {
  return sourceReadTools(
    async (_ctx, request) => {
      try {
        return await readFolderSource(FRAMEWORK_SOURCE_ROOT, request);
      } catch (error) {
        if (error instanceof WorkspaceRefusedError) return { kind: "refused", reason: error.reason, message: error.message };
        throw error;
      }
    },
    {
      names: { glob: "globWorkstationSource", read: "readWorkstationSource", grep: "grepWorkstationSource" },
      what: "Workstation's own code and the flow-state-dev packages it runs on (read-only)",
      root: "the folder holding those packages, starting with the package's folder (e.g. 'workstation/server/kit.ts', 'core/src/index.ts')",
      uses: [],
    },
  );
}

/** What the `plugins` worker flow is built with: the team's model, and the mixin. */
export interface PluginsFlowOptions {
  readonly model: string;
  readonly mixin: MixinRef;
}

/** A worker's look, on this flow and the `agent` flow: its file may set them, and the roster shows them with its model. */
export const LOOK = {
  icon: z.string().optional(),
  color: z.string().optional(),
  avatar: z
    .string()
    .refine((value) => value === BOT_AVATAR || isAvatarPicture(value), `Use "${BOT_AVATAR}", or a PNG, JPEG, WebP or SVG picture as a base64 data: address of at most ${MAX_AVATAR_LENGTH / 1024} KB.`)
    .nullable()
    .optional(),
};

/** The `plugins` worker flow: the agent's turn with only Plugin Manager's mixin, and no memory. */
export function pluginsFlow(options: PluginsFlowOptions) {
  return workerFlow(
    (installation) =>
      defineAgentWorkerFlow({ installation, workerFlow: PLUGINS_FLOW, model: options.model, maxSteps: 100, settings: LOOK, uses: [options.mixin] }),
    { showSettings: ["icon", "color", "avatar", "model"] },
  );
}
