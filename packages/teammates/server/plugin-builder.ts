/**
 * Plugin Builder: the built-in teammate that changes Teammates by writing plugins, as a draft the
 * operator reads and applies on a card in the conversation. Two pieces:
 *
 * - the mixin `pluginBuilder`, its tools over the drafts (`plugin-drafts.ts`), in two presets:
 *   `plan` for Plugin Builder, which reads drafts and installed plugins and puts a draft's card in
 *   the conversation (`offerPluginDraft`, a `data` item holding `{ draft, scope }` and nothing
 *   else), and `build` for Plugin Writer, which reads, starts, writes and deletes a draft's files in
 *   the task Plugin Builder filed for it;
 * - the `plugin-builder` worker flow both run on: the agent's turn with this mixin and no memory, so
 *   a builder turn neither records an episode nor recalls one (a worker file can add a mixin to the
 *   `agent` flow, never drop its memory).
 *
 * No tool stages, previews or applies: the card's *Show the change* is the operator's press on the
 * guarded admin action, which a model's turn can't reach. No shell, git or network tool; Plugin
 * Builder's task tools are the board's, for its writer alone (its `delegates:`).
 *
 * Only the workers whose own file picks the mixin hold the tools (`holders`, read off the server's
 * session state, never the input), and only on a trusted folder: on an untrusted one, or a server
 * running from no folder, every tool refuses and says why.
 */
import { defineMixin, handler, type MixinRef } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineAgentWorkerFlow, WORKER_ID_STATE_KEY, workerFlow } from "@flow-state-dev/workforce";
import { sourceReadTools } from "@flow-state-dev/workforce/internal";
import { WorkspaceRefusedError } from "@flow-state-dev/workspace";
import { readFolderSource } from "@flow-state-dev/workspace/internal";
import { dirname } from "node:path";
import { packageRoot } from "./package-root.ts";
import { z } from "zod";
import { PLUGIN_DRAFT_DATA_TYPE } from "../src/lib/plugin-draft.ts";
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

/** The mixin's name, as a worker file picks it: `mixins: { pluginBuilder: [plan] }`. */
export const PLUGIN_BUILDER_MIXIN = "pluginBuilder";
/**
 * The mixin's presets, as a worker file picks one: `plan` for Plugin Builder (read, offer the
 * card), `build` for Plugin Writer (read, start, write and delete a draft's files).
 */
/** Plugin Writer's worker id: the built-in worker Plugin Builder files each build to, as a task. */
export const PLUGIN_WRITER_WORKER = "teammates.plugin-writer";
export const PLUGIN_BUILDER_PRESETS = { plan: "plan", build: "build" } as const;
/** The worker flow Plugin Builder and Plugin Writer run on, as their files name it: `flow: plugin-builder`. */
export const PLUGIN_BUILDER_FLOW = "plugin-builder";

/** The folder the tools change: where `teammates` was started, whether it is trusted, and its plugin scopes. */
export interface PluginBuilderFolder {
  readonly workingRoot: string;
  readonly trusted: boolean;
  /** The scopes plugins install in: the user's `~/.flow-state/` and the folder's `.flow-state/`. */
  readonly scopes: readonly PluginScope[];
}

/** What {@link pluginBuilderMixin} is built over. */
export interface PluginBuilderOptions {
  /** The folder; absent when the server runs from none, and every tool says so. */
  readonly folder: PluginBuilderFolder | undefined;
  /** The workers whose own file picks the mixin: the only ones that may call its tools. */
  readonly holders: readonly string[];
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
const pluginSchema = z.string().min(1).max(64).describe("An installed plugin's name.");

const capped = <T>(list: readonly T[]) => ({ list: list.slice(0, MAX_LISTED), more: Math.max(0, list.length - MAX_LISTED) });

/** The drafts tools over `options.folder`, as the mixin `pluginBuilder`, for the workers in `options.holders`. */
export function pluginBuilderMixin(options: PluginBuilderOptions) {
  /** The folder, when this worker may change it. @throws Naming why not. */
  const folderFor = (ctx: BlockContext): PluginBuilderFolder => {
    // The worker the session runs, as the server wrote it, never the tool's input (BP-031).
    const worker = ctx.session.state?.[WORKER_ID_STATE_KEY];
    if (typeof worker !== "string" || !options.holders.includes(worker)) throw new Error(`Only ${options.holders.join(" or ") || "Plugin Builder"} can write plugins; this worker can't.`);
    const folder = options.folder;
    if (folder === undefined) throw new Error("Teammates isn't running from a folder here, so there is nowhere to write a plugin. Start it with `teammates start`.");
    if (!folder.trusted) throw new Error(`${folder.workingRoot} isn't a trusted folder, so Plugin Builder writes nothing here: a plugin runs with the operator's rights once applied. Trust it with \`teammates init --trust\`, then restart.`);
    return folder;
  };
  const tool = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, execute: (input: z.infer<I>, folder: PluginBuilderFolder, ctx: BlockContext) => Promise<z.infer<O>>) =>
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
    "Start a plugin draft: a plugin.json naming it, or with `from`, a copy of an installed plugin. Name the draft after the installed plugin to change that plugin in place when it is applied (any plugin, wherever it came from); give it a new name to make a separate copy.",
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
    "Write one file of a draft, whole, making its folders. Only inside the draft; never a hidden file, kit/bundle.mjs (Teammates builds it), or settings, keys or trust files. plugin.json's name is the draft's.",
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
  const listInstalledTool = tool(
    "listInstalledPlugins",
    "The plugins installed here and for you, with whether you wrote each (only those you change in place), to read as examples.",
    z.object({}),
    z.object({ plugins: z.array(z.object({ name: z.string(), scope: z.string(), source: z.string().nullable(), builtByPluginBuilder: z.boolean() })), more: z.number() }),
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

  const source = frameworkSourceTools();
  const reading = [listDraftsTool, readDraftTool, listInstalledTool, listInstalledFilesTool, readInstalledTool, source.glob, source.read, source.grep];
  return defineMixin({
    name: PLUGIN_BUILDER_MIXIN,
    presets: {
      // Plugin Builder: it reads, plans and offers the card; the build is a task for its writer.
      [PLUGIN_BUILDER_PRESETS.plan]: { tools: [...reading, offerDraftTool] },
      // Plugin Writer: it writes the draft in that task's session, and offers no card.
      [PLUGIN_BUILDER_PRESETS.build]: { tools: [...reading, startDraftTool, writeDraftTool, deleteDraftTool] },
    },
  });
}

/**
 * The folder Teammates' own package sits in beside the flow-state-dev packages it runs on: `packages/`
 * in a checkout, `node_modules/@flow-state-dev/` in an install.
 */
const FRAMEWORK_SOURCE_ROOT = dirname(packageRoot(import.meta.url));

/**
 * Three read-only tools over that folder, so the builder learns how Teammates and its packages work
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
      names: { glob: "globTeammatesSource", read: "readTeammatesSource", grep: "grepTeammatesSource" },
      what: "Teammates' own code and the flow-state-dev packages it runs on (read-only)",
      root: "the folder holding those packages, starting with the package's folder (e.g. 'teammates/server/kit.ts', 'core/src/index.ts')",
      uses: [],
    },
  );
}

/** What the `plugin-builder` worker flow is built with: the team's model, and the mixin. */
export interface PluginBuilderFlowOptions {
  readonly model: string;
  readonly mixin: MixinRef;
}

/** A worker's look, as on the `agent` flow: its file may set them, and the roster shows them with its model. */
const LOOK = { icon: z.string().optional(), color: z.string().optional() };

/** The `plugin-builder` worker flow: the agent's turn with only Plugin Builder's mixin, and no memory. */
export function pluginBuilderFlow(options: PluginBuilderFlowOptions) {
  return workerFlow(
    (installation) =>
      defineAgentWorkerFlow({ installation, workerFlow: PLUGIN_BUILDER_FLOW, model: options.model, maxSteps: 100, settings: LOOK, uses: [options.mixin] }),
    { showSettings: ["icon", "color", "model"] },
  );
}
