/**
 * Making, packing and installing kits: what `teammates kit` and the Kits screen run.
 *
 * A packed kit is a `.teammates-kit` file, a gzip tar of the kit folder, read in full before
 * anything is written: every entry is a plain file or folder inside the kit, the whole is at most
 * 20 MB and 2,000 files, and it has a valid `kit.json`. Installing extracts it to `kits/<name>/`
 * and records the file's sha256 in `kits/kits.lock.json`, so you can tell later which file you
 * installed. A kit with the name of one you have is an upgrade, and the old folder is kept under
 * `.teammates/replaced-kits/` until the next upgrade of the same kit.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { create, extract, list } from "tar";
import { z } from "zod";
import { writeFileAtomic } from "../files.ts";
import { packageRoot } from "../package-root.ts";
import { DATA_DIR, readSettings, writeSettings } from "../settings.ts";
import { kitCodeMayImport } from "./code.ts";
import { KIT_RUNTIME_MODULES } from "./runtime-contract.ts";
import { kitAt, kitManifestSchema, kitNameSchema, KIT_CODE, KIT_EXTENSION, KIT_FILE, KIT_SCREENS, KITS_DIR, KitError, starterKit, STARTER_KIT, teammatesVersion, type KitManifest } from "./manifest.ts";

/** The lock file, in `kits/`: what was installed from which file. */
const LOCK_FILE = "kits.lock.json";
/** The most a packed kit may hold. */
const MAX_KIT_BYTES = 20 * 1024 * 1024;
const MAX_KIT_FILES = 2000;
/** What `kit pack` leaves out of a kit folder. */
const NOT_PACKED = new Set(["node_modules", "out", "dist", "tsconfig.json"]);
/** The editor config a kit folder gets here; it names this machine's Teammates, so it isn't packed. */
const EDITOR_CONFIG = "tsconfig.json";

/** One kit in the lock file. */
export interface LockedKit {
  readonly version: string;
  /** The sha256 of the `.teammates-kit` it was installed from; absent for a kit made here. */
  readonly sha256?: string;
  readonly installedAt: string;
}

const names = z.array(z.string()).readonly();

/** What a kit adds, from its file list: shown before it is installed, and on the Kits screen. */
export const kitContentsSchema = z.object({
  teams: names,
  workers: names,
  skills: names,
  blocks: names,
  code: z.boolean().describe("Whether it has `kit.ts`: code that runs in the server."),
  screens: z.boolean().describe("Whether it has `components.tsx`: screens that run in the page."),
});

/** @see kitContentsSchema */
export type KitContents = z.infer<typeof kitContentsSchema>;

/** A `.teammates-kit` file, read and checked, before anything is written. */
export interface KitFileInfo {
  readonly file: string;
  readonly manifest: KitManifest;
  readonly sha256: string;
  readonly files: readonly string[];
  readonly contents: KitContents;
  /**
   * The kit by this name already installed, when there is one: this replaces it. A kit is known by
   * its name, and `author` is what its `kit.json` says, which no one checks; `kit add` shows both.
   */
  readonly replaces: { readonly version: string; readonly author: string | undefined } | undefined;
}

/** What a kit folder's file list adds. */
export function contentsOf(files: readonly string[]): KitContents {
  const match = (re: RegExp) => [...new Set(files.flatMap((f) => re.exec(f)?.[1] ?? []))].sort();
  return {
    teams: match(/^workforce\/teams\/([^/]+)\/TEAM\.md$/),
    workers: match(/^workforce\/(?:teams\/[^/]+|org)\/workers\/([^/]+)\/WORKER\.md$/),
    skills: match(/^workforce\/(?:.*\/)?skills\/([^/]+)\/SKILL\.md$/),
    blocks: match(/^workforce\/(?:.*\/)?blocks\/([^/]+)\.[cm]?tsx?$/),
    code: files.includes(KIT_CODE),
    screens: files.includes(KIT_SCREENS),
  };
}

/** The kits `kits/kits.lock.json` records. */
export function readLock(appDir: string): Record<string, LockedKit> {
  const file = join(appDir, KITS_DIR, LOCK_FILE);
  return existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { kits?: Record<string, LockedKit> }).kits ?? {}) : {};
}

function writeLock(appDir: string, kits: Record<string, LockedKit>): void {
  const sorted = Object.fromEntries(Object.entries(kits).sort(([a], [b]) => a.localeCompare(b)));
  writeFileAtomic(join(appDir, KITS_DIR, LOCK_FILE), `${JSON.stringify({ kits: sorted }, null, 2)}\n`);
}

/** Every file in a kit folder that `pack` includes, by its path there with `/` separators. */
export function kitFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      if (name.startsWith(".") || NOT_PACKED.has(name)) continue;
      const path = join(at, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new KitError([`${path} is a link. A kit's files are its own; copy the file in.`]);
      if (stat.isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join("/"));
    }
  };
  walk(dir);
  return out;
}

/** Whether a kit's screens may import `specifier`: the kit's own files, and the modules the page lends them. */
const screensMayImport = (specifier: string) => /^[./]/.test(specifier) || (KIT_RUNTIME_MODULES as readonly string[]).includes(specifier);

/**
 * The imports in a kit's TypeScript that a kit can't make, as `file: "specifier"`: `components.tsx`
 * against what its screens' build takes, every other file against what the loader takes.
 */
function forbiddenImports(dir: string, files: readonly string[]): string[] {
  const out: string[] = [];
  const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`]*?from\s*["']([^"']+)["']|(?:^|[\s;])import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  for (const rel of files.filter((f) => /\.[cm]?tsx?$/.test(f))) {
    const mayImport = rel === KIT_SCREENS ? screensMayImport : kitCodeMayImport;
    for (const match of readFileSync(join(dir, rel), "utf8").matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3]!;
      if (!mayImport(specifier)) out.push(`${rel}: "${specifier}"`);
    }
  }
  return out;
}

/**
 * Pack kit `name` in `appDir` into `<outDir>/<name>-<version>.teammates-kit`.
 *
 * @throws KitError when the kit doesn't read, or its code imports a package a kit can't reach.
 */
export async function packKit(appDir: string, name: string, outDir: string): Promise<{ file: string; sha256: string; manifest: KitManifest; files: readonly string[] }> {
  const dir = join(appDir, KITS_DIR, name);
  if (!existsSync(dir)) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  const kit = kitAt(dir);
  const files = kitFiles(dir);
  const forbidden = forbiddenImports(dir, files);
  if (forbidden.length > 0) {
    throw new KitError([`kit "${name}" imports packages a friend's Teammates won't have. Its code imports @flow-state-dev/teammates, zod and its own files; its components.tsx, react, react-dom, @flow-state-dev/teammates/ui and its own files:\n${forbidden.map((f) => `      ${f}`).join("\n")}`]);
  }
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${name}-${kit.manifest.version}${KIT_EXTENSION}`);
  await create({ gzip: true, file, cwd: dir, portable: true, noMtime: true }, files);
  return { file, sha256: sha256Of(file), manifest: kit.manifest, files };
}

/**
 * Read the `.teammates-kit` at `file` and check it, writing nothing.
 *
 * @throws KitError when it isn't a kit file, breaks a limit, holds a path outside the kit or a
 *   link, its `kit.json` doesn't read, or its name is the starter team's.
 */
export async function inspectKitFile(appDir: string, file: string): Promise<KitFileInfo> {
  if (!existsSync(file)) throw new KitError([`${file} doesn't exist.`]);
  const problems: string[] = [];
  const files: string[] = [];
  let bytes = 0;
  let manifestText: string | undefined;
  try {
    await list({
      file,
      onReadEntry: (entry) => {
        const path = entry.path.replace(/^\.\//, "").replace(/\/$/, "");
        if (entry.type === "Directory") return entry.resume();
        if (entry.type !== "File" && entry.type !== "OldFile" && entry.type !== "ContiguousFile") problems.push(`${entry.path} is a ${entry.type}, not a file. A kit holds files and folders only.`);
        else if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").includes("..")) problems.push(`${entry.path} points outside the kit.`);
        else {
          files.push(path);
          bytes += entry.size;
          if (path === KIT_FILE) {
            const chunks: Buffer[] = [];
            entry.on("data", (chunk: Buffer) => chunks.push(chunk));
            entry.on("end", () => (manifestText = Buffer.concat(chunks).toString("utf8")));
            return;
          }
        }
        entry.resume();
      },
    });
  } catch (error) {
    throw new KitError([`${file} isn't a ${KIT_EXTENSION} file: ${(error as Error).message}`]);
  }
  if (files.length > MAX_KIT_FILES) problems.push(`${file} holds ${files.length} files; a kit holds at most ${MAX_KIT_FILES}.`);
  if (bytes > MAX_KIT_BYTES) problems.push(`${file} holds ${(bytes / 1024 / 1024).toFixed(1)} MB; a kit holds at most ${MAX_KIT_BYTES / 1024 / 1024} MB.`);
  if (manifestText === undefined) problems.push(`${file} has no ${KIT_FILE}, so it isn't a kit.`);
  if (problems.length > 0) throw new KitError(problems);
  let manifest: KitManifest;
  try {
    const parsed = kitManifestSchema.safeParse(JSON.parse(manifestText!));
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `"${i.path.join(".")}": ${i.message}`).join("; "));
    manifest = parsed.data;
  } catch (error) {
    throw new KitError([`${file}: its ${KIT_FILE} doesn't read: ${(error as Error).message}`]);
  }
  if (manifest.name === STARTER_KIT) throw new KitError([`${file}: "${STARTER_KIT}" is the built-in team's name, so this kit can't be installed.`]);
  const installed = join(appDir, KITS_DIR, manifest.name);
  const previous = existsSync(join(installed, KIT_FILE)) ? kitAt(installed).manifest : undefined;
  const replaces = previous === undefined ? undefined : { version: previous.version, author: previous.author };
  return { file, manifest, sha256: sha256Of(file), files: files.sort(), contents: contentsOf(files), replaces };
}

/**
 * Install the `.teammates-kit` at `file` into `appDir`: checked as {@link inspectKitFile} checks it,
 * extracted beside `kits/`, then moved into place, so a failed install leaves no half a kit.
 *
 * @throws KitError as {@link inspectKitFile} does.
 */
export async function installKitFile(appDir: string, file: string): Promise<KitFileInfo> {
  const info = await inspectKitFile(appDir, file);
  const kits = join(appDir, KITS_DIR);
  mkdirSync(kits, { recursive: true });
  const staging = mkdtempSync(join(kits, ".incoming-"));
  try {
    await extract({ file, cwd: staging, strict: true, preservePaths: false, filter: (path) => info.files.includes(path.replace(/^\.\//, "")) || path.endsWith("/") });
    kitAt(staging); // its kit.json reads where it landed, before anything moves
    const target = join(kits, info.manifest.name);
    if (existsSync(target)) {
      const aside = join(appDir, DATA_DIR, "replaced-kits", info.manifest.name);
      rmSync(aside, { recursive: true, force: true });
      mkdirSync(join(appDir, DATA_DIR, "replaced-kits"), { recursive: true });
      renameSync(target, aside);
    }
    renameSync(staging, target);
    writeEditorConfig(target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  writeLock(appDir, { ...readLock(appDir), [info.manifest.name]: { version: info.manifest.version, sha256: info.sha256, installedAt: new Date().toISOString() } });
  return info;
}

/** Remove kit `name` from `appDir`, and from the lock file. @throws KitError when there is no such kit. */
export function removeKit(appDir: string, name: string): void {
  const dir = join(appDir, KITS_DIR, name);
  if (!existsSync(join(dir, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  rmSync(dir, { recursive: true, force: true });
  const { [name]: _removed, ...rest } = readLock(appDir);
  writeLock(appDir, rest);
}

/** What {@link createKit} starts a kit with. */
export interface CreateKitOptions {
  readonly description?: string;
  /** Start from a copy of the starter team, and turn the built-in one off: the team is then yours to change. */
  readonly fromStarter?: boolean;
}

/**
 * Make kit `name` in `appDir`: a `kit.json`, a README, a `kit.ts` to add hooks to, and either a
 * worker that joins the starter team or, with `fromStarter`, the whole starter team to change.
 *
 * @throws KitError on a bad name, or one a kit already has.
 */
export function createKit(appDir: string, name: string, options: CreateKitOptions = {}): string {
  const parsed = kitNameSchema.safeParse(name);
  if (!parsed.success) throw new KitError([`"${name}" can't name a kit: ${parsed.error.issues[0]!.message}.`]);
  if (name === STARTER_KIT) throw new KitError([`"${STARTER_KIT}" is the built-in team's name. Pick another.`]);
  const dir = join(appDir, KITS_DIR, name);
  if (existsSync(dir)) throw new KitError([`kits/${name} already exists.`]);
  const title = name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
  const manifest: KitManifest = { name, version: "0.1.0", description: options.description ?? `${title}: what this kit adds to your team.`, teammates: `>=${teammatesVersion()}` };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, KIT_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, KIT_CODE), KIT_TS);
  writeFileSync(join(dir, "README.md"), kitReadme(title, name, options.fromStarter === true));
  writeEditorConfig(dir);
  if (options.fromStarter === true) {
    cpSync(starterKit().workforceDir!, join(dir, "workforce"), { recursive: true });
    const settings = readSettings(appDir);
    writeSettings(appDir, { ...settings, disabledKits: [...new Set([...(settings.disabledKits ?? []), STARTER_KIT])].sort() });
  } else {
    const worker = join(dir, "workforce", "teams", "teammates", "workers", name);
    mkdirSync(worker, { recursive: true });
    writeFileSync(join(worker, "WORKER.md"), workerMd(title));
  }
  writeLock(appDir, { ...readLock(appDir), [name]: { version: manifest.version, installedAt: new Date().toISOString() } });
  return dir;
}

/**
 * Write `tsconfig.json` in a kit folder, so an editor resolves `@flow-state-dev/teammates`, its
 * `/ui`, `zod` and React's types to the copies this Teammates runs a kit against, the way the loader
 * and the screens' build do.
 */
function writeEditorConfig(dir: string): void {
  const root = packageRoot(import.meta.url);
  const sdk = (entry: string) => (existsSync(join(root, "dist", "sdk", `${entry}.d.ts`)) ? join(root, "dist", "sdk", `${entry}.d.ts`) : join(root, "sdk", `${entry}.ts`));
  const from = createRequire(join(root, "package.json"));
  const zod = dirname(from.resolve("zod/package.json"));
  const react = dirname(from.resolve("@types/react/package.json"));
  const config = {
    compilerOptions: {
      target: "ES2022",
      module: "preserve",
      moduleResolution: "bundler",
      allowImportingTsExtensions: true,
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      jsx: "react-jsx",
      paths: { "@flow-state-dev/teammates": [sdk("index")], "@flow-state-dev/teammates/ui": [sdk("ui")], zod: [zod], react: [react], "react/*": [`${react}/*`] },
    },
    include: ["**/*.ts", "**/*.tsx"],
  };
  writeFileSync(join(dir, EDITOR_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
}

const sha256Of = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

const KIT_TS = `import { defineTeammatesKit } from "@flow-state-dev/teammates";

/**
 * What this kit adds in code, beside its workforce/ folder. Every field is optional:
 *
 * - hooks: blocks on every teammate's conversation, at requestStarted, requestFinished and
 *   taskSettled.
 * - uses: capabilities every teammate uses (context, tools, resources).
 * - flows: flows the kit serves, which its screens can call.
 *
 * A block is made with handler, generator, sequencer or router, all from @flow-state-dev/teammates.
 */
export default defineTeammatesKit({});
`;

const workerMd = (title: string) => `---
name: ${title}
description: One line on what ${title} does for the team.
---

You are ${title}. Say here what you do, how you work, and when you hand work to a teammate.
`;

const kitReadme = (title: string, name: string, fromStarter: boolean) => `# ${title}

${
  fromStarter
    ? "Your team: a copy of the team Teammates starts with, to change as you like. Its workers are under\n`workforce/teams/teammates/workers/`, and the team's own instructions in `workforce/teams/teammates/TEAM.md`."
    : `A kit for Teammates. It adds a worker to the team, in \`workforce/teams/teammates/workers/${name}/WORKER.md\`.`
}

- **Workers, skills and packages** go under \`workforce/\`, as the workforce folder's convention lays them out.
- **Tools** are blocks: a file in \`workforce/blocks/\` default-exports one, and a worker's \`tools:\` line grants it.
- **Hooks, capabilities and flows** go in \`kit.ts\`.
- **Screens** go in \`components.tsx\`: it default-exports \`defineScreens({ panelTabs, pages })\` from \`@flow-state-dev/teammates/ui\`, a tab in each teammate's panel and a page in the sidebar.

Restart Teammates to pick up a change, from Settings or Kits in the app. Share the kit with *Export* on the Kits screen, or \`teammates kit pack ${name}\`.
`;
