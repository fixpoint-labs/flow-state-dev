// FIX-3173 (epic FIX-3166).
/**
 * `add`, `pack` and `share`: the plugin commands every app built on
 * `createAppCli` has, mounted as `AppCommand`s beside `init`, `start` and
 * `doctor`. Each parses its arguments, resolves the folder as `init` and
 * `start` do, calls `addPlugin`, `packPlugin` or `sharePlugin`, and prints what
 * it did; the rules (the source's shape, trust, the fetch, the limits) are
 * those functions', and their refusals are printed as they are, exit 1.
 */
import { resolve } from "node:path";
import { errorText } from "@flow-state-dev/core/helpers";
import { addPlugin, admittedRemote, type PluginShown } from "../plugins/add";
import { escapeControls, packPlugin, sharePlugin } from "../plugins/pack";
import { AppHostError } from "../server/host-error";
import type { AppCliIo, AppCommand } from "./cli";
import { resolveFolder, type Principals } from "./folder";

/** Bad arguments: exit 2, as the built-ins' usage errors. */
const EXIT_USAGE = 2;

/** What the plugin commands need from the CLI that mounts them. */
export interface PluginCommandsOptions {
  /** The app's name, for the `add` lines `share` prints. */
  readonly app: string;
  /** The folder `add` writes to when none is named and this one isn't an app's. */
  readonly defaultFolder: string;
  /** Whether the app serves one person or many: on `"multi"`, `add --scope user` is refused. */
  readonly principals: Principals;
}

/** `add`, `pack` and `share`, as `AppCommand`s. */
export function pluginCommands({ app, defaultFolder, principals }: PluginCommandsOptions): Readonly<Record<"add" | "pack" | "share", AppCommand>> {
  return {
    add: {
      summary: "Add a plugin, shown first: <source> [folder] (--scope folder|user)",
      options: { scope: { type: "string" } },
      async run({ values, positionals }, io) {
        const [source, folder] = positionals;
        if (source === undefined) throw new AppHostError(`Name the plugin to add: ${app} add <pack.fsd-plugin | https or ssh git URL> [folder]`, EXIT_USAGE);
        const scope = values.scope ?? "folder";
        if (scope !== "folder" && scope !== "user") throw new AppHostError(`Invalid scope: ${String(scope)}. It is folder or user`, EXIT_USAGE);
        const { workingRoot } = resolveFolder({ folder, cwd: io.cwd, defaultFolder });
        const canPrompt = io.prompt !== undefined;
        const added = await plugin(() =>
          addPlugin(source, {
            workingRoot,
            scope,
            principals,
            allow: async (shown) => {
              writeShown(shown, io);
              if (!canPrompt) return false;
              return /^y(es)?$/i.test((await io.prompt!("Enable this tree? [y/N] ")).trim());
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
        io.write(`Packed: ${shared.file}`);
        io.write(`Add it from the file: ${app} add ${shellQuote(shared.file)}`);
        if (shared.remote === undefined) return 0;
        // The remote is whatever `origin` says: printed as a command only when `add` admits it, and quoted.
        const admitted = admittedRemote(shared.remote);
        if ("refused" in admitted) io.write(`The folder's git remote can't be shared as a command: ${escapeControls(admitted.refused)}`);
        else io.write(`Add it from git: ${app} add ${shellQuote(shared.remote)}`);
        return 0;
      },
    },
  };

  /** `pack`'s and `share`'s plugin folder and output folder, against the io's folder. */
  function packArgs(command: string, positionals: readonly string[], out: unknown, io: AppCliIo): { dir: string; outDir: string } {
    const [dir] = positionals;
    if (dir === undefined) throw new AppHostError(`Name the plugin folder: ${app} ${command} <plugin-dir> [--out dir]`, EXIT_USAGE);
    return { dir: resolve(io.cwd, dir), outDir: resolve(io.cwd, typeof out === "string" ? out : ".") };
  }
}

/** The tree `add` asks about: its files, the working-root files it reads, where it lands, its hash and the one it replaces. */
function writeShown(shown: PluginShown, io: AppCliIo): void {
  io.write(`${shown.name} ${shown.version}: ${shown.files.length} file${shown.files.length === 1 ? "" : "s"}, to ${shown.path}`);
  for (const file of shown.files) io.write(`  ${file}`);
  if (shown.workingRootFiles.length > 0) {
    io.write(`With ${shown.workingRootFiles.length} file${shown.workingRootFiles.length === 1 ? "" : "s"} of this folder it reads, hashed with it (a change turns it off until it is added again):`);
    for (const file of shown.workingRootFiles) io.write(`  ${file}`);
  }
  io.write(`Hash: ${shown.hash}`);
  if (shown.replaces !== undefined) io.write(`Replaces the enabled tree: ${shown.replaces}`);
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
