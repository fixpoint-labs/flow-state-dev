/**
 * Kit Builder's tools, as the capability `kitBuilder`: a teammate that changes Teammates itself
 * by making kits in the app folder's `kits/` and writing their files, never the app's own code,
 * settings or keys. Its tools:
 *
 * - `listKits`, `listKitFiles`, `readKitFile`: every kit and its files, the built-in starter team
 *   included, which it reads as an example;
 * - `createKit`, `writeKitFile`, `deleteKitFile`: a kit made as the Kits screen makes one, and its
 *   files changed, each confined to that kit's folder (`kits/builder.ts` says how);
 * - `checkKit`: the next start's own steps, run without starting (`kits/check.ts`);
 * - `applyKits`: check, then restart the server on the user's yes, as Settings' Restart does.
 *
 * No shell, no git, no network, no coding run: a kit is local, and a change to it needs no pull
 * request. A change takes effect at the restart.
 *
 * Only a worker whose own file picks the capability holds the tools (`holders`): a worker hired
 * later that names them is refused, as the reviewers' tool refuses one. Applying is held as a hire
 * is: only on a turn the user's own message started (a page or a teammate's message can't ask for
 * it), never past a failing check, and only on the user's approval, which names the kits.
 */
import { defineCapability, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { isUserTurn, WORKER_ID_STATE_KEY } from "@flow-state-dev/workforce";
import { z } from "zod";
import { NO_RESTART, restartServer, type AdminOptions } from "./admin.ts";
import { builderKits, deleteKitFile, kitFiles, readKitFile, writeKitFile } from "./kits/builder.ts";
import { checkKits } from "./kits/load.ts";
import { kitNameSchema } from "./kits/manifest.ts";
import { createKit } from "./kits/share.ts";

/** The capability's name, as a worker file picks it: `capabilities: { kitBuilder: [tools] }`. */
export const KIT_BUILDER_CAPABILITY = "kitBuilder";

/** The app folder the tools change, and how its server restarts: what `openTeammatesApp` knows. */
export type KitBuilderApp = Pick<AdminOptions, "appDir" | "env" | "restart" | "port">;

/** What {@link kitBuilderCapability} is built over. */
export interface KitBuilderOptions {
  /** The app folder; absent when the server runs from none, and every tool says so. */
  readonly app: KitBuilderApp | undefined;
  /** The workers whose own file picks the capability: the only ones that may call its tools. */
  readonly holders: readonly string[];
}

/** The most files a listing names per kit, and the most problems a check hands back: a tool's answer is recorded. */
const MAX_LISTED = 200;
const MAX_PROBLEMS = 20;
const MAX_PROBLEM_CHARS = 2000;

const kitPathSchema = z.string().max(500).describe("The file's path in the kit, with / between names, such as workforce/blocks/greet.ts.");
const checkSchema = z.object({ ok: z.boolean(), problems: z.array(z.string()), kits: z.array(z.string()) });

/** `kits` named for the user: `kit "a"`, or `kits "a" and "b"`. */
const named = (kits: readonly string[]) => {
  const quoted = kits.map((kit) => `"${kit}"`);
  return quoted.length === 1 ? `kit ${quoted[0]}` : `kits ${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
};

const bounded = (problems: readonly string[]) => {
  const kept = problems.slice(0, MAX_PROBLEMS).map((p) => (p.length > MAX_PROBLEM_CHARS ? `${p.slice(0, MAX_PROBLEM_CHARS)}…` : p));
  return problems.length > MAX_PROBLEMS ? [...kept, `…and ${problems.length - MAX_PROBLEMS} more.`] : kept;
};

/** The kit tools over `options.app`, as the capability `kitBuilder`, for the workers in `options.holders`. */
export function kitBuilderCapability(options: KitBuilderOptions) {
  /** The app folder, when this worker may change it. @throws Naming why not. */
  const appFor = (ctx: BlockContext): KitBuilderApp => {
    const worker = ctx.session.state?.[WORKER_ID_STATE_KEY];
    if (typeof worker !== "string" || !options.holders.includes(worker)) throw new Error(`Only ${options.holders.join(" or ") || "Kit Builder"} can change kits; this worker can't.`);
    if (options.app === undefined) throw new Error("Teammates isn't running from an app folder here, so there are no kits to build. Start it with `teammates start`.");
    return options.app;
  };
  const tool = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, execute: (input: z.infer<I>, app: KitBuilderApp, ctx: BlockContext) => Promise<z.infer<O>> | z.infer<O>) =>
    handler({ name, description, inputSchema, outputSchema, execute: async (input: z.infer<I>, ctx: BlockContext) => execute(input, appFor(ctx), ctx) });

  const listKitsTool = tool(
    "listKits",
    "Every kit in the app folder, on or off: its name, description, whether it is the built-in starter team (read it, never change it), and its files.",
    z.object({}),
    z.object({ kits: z.array(z.object({ name: z.string(), description: z.string().nullable(), enabled: z.boolean(), builtIn: z.boolean(), files: z.array(z.string()), moreFiles: z.number(), problem: z.string().nullable() })) }),
    async (_input, app) => ({ kits: (await builderKits(app.appDir)).map((kit) => ({ ...kit, files: kit.files.slice(0, MAX_LISTED), moreFiles: Math.max(0, kit.files.length - MAX_LISTED) })) }),
  );
  const createKitTool = tool(
    "createKit",
    "Make a kit in kits/: a kit.json, a README, a kit.ts to add hooks to, and a starter worker file to rename or replace. It is on, and runs at the next restart.",
    z.object({ name: kitNameSchema.describe("The kit's name and its folder's: lowercase letters, digits and single hyphens."), description: z.string().trim().min(1).max(200).optional().describe("One line on what the kit adds.") }),
    z.object({ name: z.string(), path: z.string() }),
    async ({ name, description }, app) => {
      await createKit(app.appDir, name, description === undefined ? {} : { description });
      return { name, path: `kits/${name}` };
    },
  );
  const listKitFilesTool = tool(
    "listKitFiles",
    "A kit's files, by path in the kit. `starter` lists the built-in team's workforce/ folder.",
    z.object({ kit: z.string() }),
    z.object({ kit: z.string(), files: z.array(z.string()), moreFiles: z.number() }),
    async ({ kit }, app) => {
      const files = await kitFiles(app.appDir, kit);
      return { kit, files: files.slice(0, MAX_LISTED), moreFiles: Math.max(0, files.length - MAX_LISTED) };
    },
  );
  const readKitFileTool = tool(
    "readKitFile",
    "Read one file of a kit, by its path in the kit. `starter`'s files are examples: read them, never change them.",
    z.object({ kit: z.string(), path: kitPathSchema }),
    z.object({ path: z.string(), content: z.string() }),
    ({ kit, path }, app) => readKitFile(app.appDir, kit, path),
  );
  const writeKitFileTool = tool(
    "writeKitFile",
    "Write one file of a kit in kits/, whole, making its folders. Only inside that kit, only files a kit holds; never the starter team. It runs at the next restart.",
    z.object({ kit: z.string(), path: kitPathSchema, content: z.string().describe("The file's whole text.") }),
    z.object({ path: z.string(), bytes: z.number(), created: z.boolean() }),
    ({ kit, path, content }, app) => writeKitFile(app.appDir, kit, path, content),
  );
  const deleteKitFileTool = tool(
    "deleteKitFile",
    "Delete one file of a kit in kits/. A kit keeps its kit.json.",
    z.object({ kit: z.string(), path: kitPathSchema }),
    z.object({ path: z.string(), deleted: z.literal(true) }),
    async ({ kit, path }, app) => {
      await deleteKitFile(app.appDir, kit, path);
      return { path: `kits/${kit}/${path}`, deleted: true as const };
    },
  );
  const checkKitTool = tool(
    "checkKit",
    "Check the app folder's kits as the next start would load them, without restarting: each kit.json, the merged team and its code, the workers' files, the screens. Names each problem's file as kits/<name>/…; ok means a restart would load them.",
    z.object({ kit: kitNameSchema.describe("The kit you changed: a problem is also that it's turned off.") }),
    checkSchema,
    async ({ kit }, app) => {
      const check = await checkKits(app.appDir, [kit]);
      return { ...check, problems: bounded(check.problems), kits: [...check.kits] };
    },
  );
  const applyKitsTool = tool(
    "applyKits",
    "Apply kits: check them, then, on the user's yes, restart Teammates so the change runs. Only when the user asks, in their own message. Nothing is restarted when the check fails: its problems come back instead.",
    z.object({ kits: z.array(kitNameSchema).min(1).max(20).describe("The kits the change is to, named in the approval.") }),
    z.object({ applied: z.boolean(), problems: z.array(z.string()), message: z.string() }),
    async ({ kits }, app, ctx) => {
      if (!isUserTurn(ctx)) throw new Error("A kit is applied only on a turn the user's own message started; this one can't. Nothing was restarted.");
      const asked = [...new Set(kits)];
      const check = await checkKits(app.appDir, asked);
      if (!check.ok) return { applied: false, problems: bounded(check.problems), message: "The check failed, so nothing was applied. Fix each problem, check again, then apply." };
      if (app.restart === undefined) return { applied: false, problems: [], message: `The ${named(asked)} pass the check. ${NO_RESTART}` };
      // The user's turn can hold text the worker read that asks for this: the user says yes to each restart.
      if (ctx.suspend === undefined) throw new Error("This server can't ask the user to approve, and Teammates restarts only on their yes. Nothing was restarted.");
      await ctx.suspend({ reason: "user_approval", message: `Restart Teammates to apply ${named(asked)}? The page reconnects once it is back.`, data: { kits: asked }, allow: ["approve", "reject"] });
      restartServer(app);
      return { applied: true, problems: [], message: `Teammates is restarting with ${named(asked)}. The change runs once the page reconnects.` };
    },
  );

  return defineCapability({
    name: KIT_BUILDER_CAPABILITY,
    presets: { tools: { tools: [listKitsTool, createKitTool, listKitFilesTool, readKitFileTool, writeKitFileTool, deleteKitFileTool, checkKitTool, applyKitsTool] }, default: ["tools"] },
  });
}
