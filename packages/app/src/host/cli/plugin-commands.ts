// FIX-3173 (epic FIX-3166).
/**
 * `add`, `pack`, `share` and `link`: the plugin commands every app built on
 * `createAppCli` has, mounted as `AppCommand`s beside `init`, `start` and
 * `doctor`. Each parses its arguments, resolves the folder as `init` and
 * `start` do, calls `addPlugin`, `packPlugin`, `sharePlugin` or `linkPlugin`, and prints what
 * it did; the rules (the source's shape, trust, the fetch, the limits) are
 * those functions', and their refusals are printed as they are, exit 1.
 */
import { resolve } from "node:path";
import { errorText } from "@flow-state-dev/core/helpers";
import { addPlugin, type PluginAllow, type PluginShown } from "../plugins/add";
import { admittedRemote } from "../plugins/fetch-tree";
import { linkPlugin } from "../plugins/link";
import { escapeControls, packPlugin, sharePlugin } from "../plugins/pack";
import { keyRequestLine } from "../../admin/contract";
import { AppHostError } from "../server/host-error";
import type { AppCliIo, AppCommand } from "./cli";
import { resolveFolder, type Principals } from "./folder";

/** Bad arguments: exit 2, as the built-ins' usage errors. */
const EXIT_USAGE = 2;

/** What the plugin commands need from the CLI that mounts them. */
export interface PluginCommandsOptions {
  /** The app's command, for the `add` lines `share` prints. */
  readonly command: string;
  /** The folder `add` writes to when none is named and this one isn't an app's. */
  readonly defaultFolder: string;
  /** The default folder the app had under its old name (`FormerName.defaultFolder`). */
  readonly formerDefaultFolder?: string;
  /** Whether the app serves one person or many: on `"multi"`, `add --scope user` is refused. */
  readonly principals: Principals;
}

/** `add`, `pack`, `share` and `link`, as `AppCommand`s. */
export function pluginCommands({ command, defaultFolder, formerDefaultFolder, principals }: PluginCommandsOptions): Readonly<Record<"add" | "pack" | "share" | "link", AppCommand>> {
  return {
    add: {
      summary: "Add a plugin, shown first: <source> [folder] (--scope folder|user)",
      options: { scope: { type: "string" } },
      async run({ values, positionals }, io) {
        const [source, folder] = positionals;
        if (source === undefined) throw new AppHostError(`Name the plugin to add: ${command} add <pack.fsd-plugin | https or ssh git URL> [folder]`, EXIT_USAGE);
        const scope = values.scope ?? "folder";
        if (scope !== "folder" && scope !== "user") throw new AppHostError(`Invalid scope: ${String(scope)}. It is folder or user`, EXIT_USAGE);
        const { workingRoot } = resolveFolder({ folder, cwd: io.cwd, defaultFolder, formerDefaultFolder });
        const canPrompt = io.prompt !== undefined;
        const added = await plugin(() =>
          addPlugin(source, {
            workingRoot,
            scope,
            principals,
            allow: async (shown): Promise<boolean | PluginAllow> => {
              writeShown(shown, io);
              if (!canPrompt) return false;
              const yes = async (question: string) => /^y(es)?$/i.test((await io.prompt!(question)).trim());
              // The card's switch, one per plugin whose libraries carry an install script, asked before the yes;
              // with safe mode off every script runs, so there is nothing to switch.
              const scripts: string[] = [];
              if (shown.safeMode) {
                for (const tree of [shown, ...shown.dependencies]) {
                  const scripted = tree.libraries.filter((library) => library.installScript).map((library) => library.name);
                  if (scripted.length > 0 && (tree.scriptsAllowed || (await yes(`Allow install scripts for ${tree.name} (${scripted.join(", ")})? [y/N] `)))) scripts.push(tree.name);
                }
              }
              const question = shown.dependencies.length === 0 ? "Enable this tree? [y/N] " : `Enable these ${shown.dependencies.length + 1} trees? [y/N] `;
              return (await yes(question)) && { scripts };
            },
          }),
        );
        if (!added.added) {
          io.write(canPrompt ? "Nothing added." : "Nothing added: there is no terminal to ask on.");
          return canPrompt ? 0 : 1;
        }
        io.write(`Added ${added.name} to ${added.path}, enabled at ${added.hash}.`);
        return 0;
      },
    },
    pack: {
      summary: "Pack a plugin folder into one archive: <plugin-dir> (--out dir)",
      options: { out: { type: "string" } },
      async run({ values, positionals }, io) {
        const { dir, outDir } = packArgs("pack", positionals, values.out, io);
        const packed = await plugin(() => packPlugin(dir, outDir));
        if (packed.moved !== undefined) io.write(packed.moved);
        io.write(`Packed ${packed.name} ${packed.version}: ${packed.file}`);
        return 0;
      },
    },
    share: {
      summary: "Pack a plugin, and name the ways to add it: <plugin-dir> (--out dir)",
      options: { out: { type: "string" } },
      async run({ values, positionals }, io) {
        const { dir, outDir } = packArgs("share", positionals, values.out, io);
        const shared = await plugin(() => sharePlugin(dir, outDir));
        if (shared.moved !== undefined) io.write(shared.moved);
        io.write(`Packed: ${shared.file}`);
        io.write(`Add it from the file: ${command} add ${shellQuote(shared.file)}`);
        if (shared.remote === undefined) return 0;
        // The remote is whatever `origin` says: printed as a command only when `add` admits it, and quoted.
        const admitted = admittedRemote(shared.remote);
        if ("refused" in admitted) io.write(`The folder's git remote can't be shared as a command: ${escapeControls(admitted.refused)}`);
        else io.write(`Add it from git: ${command} add ${shellQuote(shared.remote)}`);
        return 0;
      },
    },
    link: {
      summary: "Load a plugin from its source folder, in developer mode, shown first: <plugin-dir> [folder] (--scope folder|user)",
      options: { scope: { type: "string" } },
      async run({ values, positionals }, io) {
        const [dir, folder] = positionals;
        if (dir === undefined) throw new AppHostError(`Name the plugin's source folder: ${command} link <plugin-dir> [folder]`, EXIT_USAGE);
        const scope = values.scope ?? "folder";
        if (scope !== "folder" && scope !== "user") throw new AppHostError(`Invalid scope: ${String(scope)}. It is folder or user`, EXIT_USAGE);
        const { workingRoot } = resolveFolder({ folder, cwd: io.cwd, defaultFolder, formerDefaultFolder });
        const canPrompt = io.prompt !== undefined;
        const linked = await plugin(() =>
          linkPlugin(resolve(io.cwd, dir), {
            workingRoot,
            scope,
            principals,
            allow: async (shown) => {
              io.write(`${shown.name} ${shown.version}, in developer mode from ${escapeControls(shown.folder)}: ${shown.files.length} file${shown.files.length === 1 ? "" : "s"}, its node_modules and .git left to you`);
              for (const file of shown.files) io.write(`  ${escapeControls(file)}`);
              writeWorkingRootFiles(shown.workingRootFiles, "linked", io);
              io.write(`Hash: ${shown.hash}`);
              io.write("It loads from this folder at this hash: an edit turns it off until you link it again.");
              if (!canPrompt) return false;
              return /^y(es)?$/i.test((await io.prompt!("Link this folder? [y/N] ")).trim());
            },
          }),
        );
        if (!linked.linked) {
          io.write(canPrompt ? "Nothing linked." : "Nothing linked: there is no terminal to ask on.");
          return canPrompt ? 0 : 1;
        }
        io.write(`Linked ${linked.name} from ${escapeControls(linked.folder)}, enabled at ${linked.hash}.`);
        return 0;
      },
    },
  };

  /** `pack`'s and `share`'s plugin folder and output folder, against the io's folder. */
  function packArgs(name: string, positionals: readonly string[], out: unknown, io: AppCliIo): { dir: string; outDir: string } {
    const [dir] = positionals;
    if (dir === undefined) throw new AppHostError(`Name the plugin folder: ${command} ${name} <plugin-dir> [--out dir]`, EXIT_USAGE);
    return { dir: resolve(io.cwd, dir), outDir: resolve(io.cwd, typeof out === "string" ? out : ".") };
  }
}

/**
 * The trees `add` asks about, on one yes: the plugin's files, the working-root files it reads,
 * where it lands, its hash and the one it replaces; then each plugin it pulls in, the same way,
 * and each folder dependency it waits on.
 */
function writeShown(shown: PluginShown, io: AppCliIo): void {
  io.write(`${shown.name} ${shown.version}: ${shown.files.length} file${shown.files.length === 1 ? "" : "s"}, to ${shown.path}`);
  for (const file of shown.files) io.write(`  ${file}`);
  writeWorkingRootFiles(shown.workingRootFiles, "added", io);
  io.write(`Hash: ${shown.hash}`);
  if (shown.replaces !== undefined) io.write(`Replaces the enabled tree: ${shown.replaces}`);
  writeKeys(shown, "", io);
  writeLibraries(shown, "", io);
  for (const dependency of shown.dependencies) {
    const needed = `needed by ${dependency.pulledInBy.join(", ")}`;
    if (dependency.turnsOn) io.write(`Pulls in ${dependency.name} ${dependency.version}, ${needed}: turns on the copy installed at ${dependency.path}`);
    else io.write(`Pulls in ${dependency.name} ${dependency.version}, ${needed}: ${dependency.files.length} file${dependency.files.length === 1 ? "" : "s"} from ${escapeControls(dependency.source ?? "")}, to ${dependency.path}`);
    if (!dependency.turnsOn) for (const file of dependency.files) io.write(`  ${file}`);
    io.write(`  Hash: ${dependency.hash}`);
    if (dependency.replaces !== undefined) io.write(`  Replaces the enabled tree: ${dependency.replaces}`);
    writeKeys(dependency, "  ", io);
    writeLibraries(dependency, "  ", io);
  }
  if ([shown, ...shown.dependencies].some((tree) => tree.libraries.some((library) => library.installScript))) {
    io.write(shown.safeMode ? "Safe mode is on: install scripts stay off unless you allow them for this plugin." : "Safe mode is off: every install script runs.");
  }
  for (const { name, from, by } of shown.waiting) {
    io.write(`Waits on ${name} (${escapeControls(from)}), needed by ${by}: it isn't installed and on, so ${by} won't load until it is.`);
  }
}

/** The files of the working root a plugin reads, `again` being how it is enabled once one of them changes. */
function writeWorkingRootFiles(files: readonly string[], again: "added" | "linked", io: AppCliIo): void {
  if (files.length === 0) return;
  io.write(`With ${files.length} file${files.length === 1 ? "" : "s"} of this folder it reads, hashed with it (a change turns it off until it is ${again} again):`);
  for (const file of files) io.write(`  ${escapeControls(file)}`);
}

/** The keys a plugin takes, one line each, with where it says it sends each: its own word. */
function writeKeys(tree: Pick<PluginShown, "keys">, indent: string, io: AppCliIo): void {
  for (const key of tree.keys ?? []) io.write(`${indent}It ${keyRequestLine(key)} Set it in Settings, or in the folder's .flow-state/.env.`);
}

/** A tree's libraries, as one line under it: each name and version, marked when it carries an install script. */
function writeLibraries(tree: Pick<PluginShown, "libraries">, indent: string, io: AppCliIo): void {
  if (tree.libraries.length === 0) return;
  const listed = tree.libraries.map((library) => `${escapeControls(library.name)} ${escapeControls(library.version)}${library.installScript ? " (install script)" : ""}`);
  io.write(`${indent}Libraries, installed from its lockfile after the yes: ${listed.join(", ")}`);
}

/** A plugin function's refusal, printed as it is: exit 1, or the exit code an `AppHostError` carries. */
async function plugin<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AppHostError) throw error;
    throw new AppHostError(errorText(error), 1);
  }
}

/** `value` as one POSIX shell argument: single-quoted, each `'` written `'\''`. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
