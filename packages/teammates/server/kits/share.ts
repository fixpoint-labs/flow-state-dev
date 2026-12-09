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
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { create, entries, extract } from "tar";
import { z } from "zod";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { KIT_IMPORTS, kitCodeMayImport } from "./code.ts";
import { KIT_RUNTIME_MODULES } from "./runtime-contract.ts";
import { DATA_DIR, readSettings, writeSettings } from "../settings.ts";
import { kitAt, kitManifestSchema, kitNameSchema, KIT_CODE, KIT_EXTENSION, KIT_FILE, KIT_SCREENS, KITS_DIR, KitError, starterKit, STARTER_KIT, teammatesVersion, walkKit, type KitManifest } from "./manifest.ts";

/** The lock file, in `kits/`: what was installed from which file. */
const LOCK_FILE = "kits.lock.json";
/** The most a packed kit may hold. */
const MAX_KIT_BYTES = 20 * 1024 * 1024;
const MAX_KIT_FILES = 2000;
/** What `kit pack` leaves out of a kit folder, beside what {@link walkKit} skips: a kit doesn't hold them. */
export const NOT_PACKED = new Set(["out", "dist"]);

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

async function writeLock(appDir: string, kits: Record<string, LockedKit>): Promise<void> {
  const sorted = Object.fromEntries(Object.entries(kits).sort(([a], [b]) => a.localeCompare(b)));
  await atomicWriteFile(join(appDir, KITS_DIR, LOCK_FILE), `${JSON.stringify({ kits: sorted }, null, 2)}\n`);
}

/** Kit `name`'s folder in `appDir`. @throws KitError when `name` isn't a kit name, so it can't point outside `kits/`. */
export function kitDir(appDir: string, name: string): string {
  if (!kitNameSchema.safeParse(name).success) throw new KitError([`"${name}" isn't a kit name.`]);
  return join(appDir, KITS_DIR, name);
}

/** Whether a kit's screens may import the bare `specifier`: the modules the page lends them. */
const screensMayImport = (specifier: string) => (KIT_RUNTIME_MODULES as readonly string[]).includes(specifier);

/**
 * The imports in a kit's TypeScript a friend's copy can't follow: `packages`, bare imports a kit
 * can't make, as `file: "specifier"`, with `components.tsx` held to what its screens' build takes and
 * every other file to what the loader takes; and `outside`, a path that leaves the kit folder, which
 * pack doesn't take, or an absolute one, which names this machine.
 */
function forbiddenImports(dir: string, files: readonly string[]): { packages: string[]; outside: string[] } {
  const packages: string[] = [];
  const outside: string[] = [];
  const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`]*?from\s*["']([^"']+)["']|(?:^|[\s;])import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  for (const rel of files.filter((f) => /\.[cm]?tsx?$/.test(f))) {
    const mayImport = rel === KIT_SCREENS ? screensMayImport : kitCodeMayImport;
    for (const match of readFileSync(join(dir, rel), "utf8").matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3]!;
      if (/^[./]/.test(specifier)) {
        const up = relative(dir, resolve(dirname(join(dir, rel)), specifier));
        if (isAbsolute(specifier) || up === ".." || up.startsWith(`..${sep}`)) {
          outside.push(`kit file ${rel} imports "${specifier}", which is outside the kit, so a friend's copy won't have it. Copy the file into the kit.`);
        }
      } else if (!mayImport(specifier)) packages.push(`${rel}: "${specifier}"`);
    }
  }
  return { packages, outside };
}

/**
 * Pack kit `name` in `appDir` into `<outDir>/<name>-<version>.teammates-kit`.
 *
 * @throws KitError when `name` isn't a kit name, the kit doesn't read, or its code imports a package a kit can't reach or a
 *   file outside the kit.
 */
export async function packKit(appDir: string, name: string, outDir: string): Promise<{ file: string; sha256: string; manifest: KitManifest; files: readonly string[] }> {
  const dir = kitDir(appDir, name);
  if (!existsSync(dir)) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  const kit = kitAt(dir);
  const files = walkKit(dir, NOT_PACKED);
  const { packages, outside } = forbiddenImports(dir, files);
  const problems = [...outside];
  if (packages.length > 0) {
    problems.unshift(`kit "${name}" imports packages a friend's Teammates won't have. A kit imports ${KIT_IMPORTS}. Its ${KIT_SCREENS} imports ${KIT_RUNTIME_MODULES.join(", ")} and its own files.\n${packages.map((f) => `      ${f}`).join("\n")}`);
  }
  if (problems.length > 0) throw new KitError(problems);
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
  return inspectAt(appDir, file, file);
}

/** {@link inspectKitFile} on the bytes at `source`, naming them `file`: install checks its own copy. */
async function inspectAt(appDir: string, source: string, file: string): Promise<KitFileInfo> {
  if (!existsSync(source)) throw new KitError([`${file} doesn't exist.`]);
  const problems: string[] = [];
  const files: string[] = [];
  let bytes = 0;
  let manifestText: string | undefined;
  try {
    // The limit is checked as each entry is read, before its body is kept: a small file can inflate
    // to far more than the limit. A body this doesn't read is skipped when the next entry is read.
    for await (const entry of entries(createReadStream(source))) {
      const path = entry.path.replace(/^\.\//, "").replace(/\/$/, "");
      if (entry.type === "Directory") continue;
      if (entry.type !== "File" && entry.type !== "OldFile" && entry.type !== "ContiguousFile") problems.push(`${entry.path} is a ${entry.type}, not a file. A kit holds files and folders only.`);
      else if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").includes("..")) problems.push(`${entry.path} points outside the kit.`);
      else {
        files.push(path);
        bytes += entry.size;
        if (bytes > MAX_KIT_BYTES) {
          problems.push(`${file} holds more than ${MAX_KIT_BYTES / 1024 / 1024} MB; a kit holds at most ${MAX_KIT_BYTES / 1024 / 1024} MB.`);
          break;
        }
        if (path === KIT_FILE) manifestText = await entry.text();
      }
    }
  } catch (error) {
    throw new KitError([`${file} isn't a ${KIT_EXTENSION} file: ${(error as Error).message}`]);
  }
  if (files.length > MAX_KIT_FILES) problems.push(`${file} holds ${files.length} files; a kit holds at most ${MAX_KIT_FILES}.`);
  if (manifestText === undefined && bytes <= MAX_KIT_BYTES) problems.push(`${file} has no ${KIT_FILE}, so it isn't a kit.`);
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
  return { file, manifest, sha256: sha256Of(source), files: files.sort(), contents: contentsOf(files), replaces };
}

/**
 * Install the `.teammates-kit` at `file` into `appDir`, when its sha256 is still `approvedSha256`,
 * the one {@link inspectKitFile} showed: the file is copied once, and that copy is what is hashed,
 * checked as {@link inspectKitFile} checks it, and extracted. It is extracted beside `kits/`, then
 * moved into place, so a failed install leaves no half a kit.
 *
 * @throws KitError when the file changed after it was shown, or as {@link inspectKitFile} does.
 */
export async function installKitFile(appDir: string, file: string, approvedSha256: string): Promise<KitFileInfo> {
  if (!existsSync(file)) throw new KitError([`${file} doesn't exist.`]);
  const kits = join(appDir, KITS_DIR);
  mkdirSync(kits, { recursive: true });
  const work = mkdtempSync(join(kits, ".incoming-"));
  try {
    const copy = join(work, `kit${KIT_EXTENSION}`);
    cpSync(file, copy);
    const sha256 = sha256Of(copy);
    if (sha256 !== approvedSha256) {
      throw new KitError([`${file} changed after it was shown: its sha256 is now ${sha256}, not ${approvedSha256}. Run kit add again to see what it holds.`]);
    }
    const info = await inspectAt(appDir, copy, file);
    const staging = join(work, "kit");
    mkdirSync(staging);
    await extract({ file: copy, cwd: staging, strict: true, preservePaths: false, filter: (path) => info.files.includes(path.replace(/^\.\//, "")) || path.endsWith("/") });
    kitAt(staging); // its kit.json reads where it landed, before anything moves
    const target = join(kits, info.manifest.name);
    if (existsSync(target)) {
      const aside = join(appDir, DATA_DIR, "replaced-kits", info.manifest.name);
      rmSync(aside, { recursive: true, force: true });
      mkdirSync(join(appDir, DATA_DIR, "replaced-kits"), { recursive: true });
      renameSync(target, aside);
    }
    renameSync(staging, target);
    await writeLock(appDir, { ...readLock(appDir), [info.manifest.name]: { version: info.manifest.version, sha256, installedAt: new Date().toISOString() } });
    return info;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Remove kit `name` from `appDir`, and from the lock file. @throws KitError when `name` isn't a kit name, or there is no such kit. */
export async function removeKit(appDir: string, name: string): Promise<void> {
  const dir = kitDir(appDir, name);
  if (!existsSync(join(dir, KIT_FILE))) throw new KitError([`There is no kit named "${name}" in ${join(appDir, KITS_DIR)}.`]);
  rmSync(dir, { recursive: true, force: true });
  const { [name]: _removed, ...rest } = readLock(appDir);
  await writeLock(appDir, rest);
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
export async function createKit(appDir: string, name: string, options: CreateKitOptions = {}): Promise<string> {
  const parsed = kitNameSchema.safeParse(name);
  if (!parsed.success) throw new KitError([`"${name}" can't name a kit: ${parsed.error.issues[0]!.message}.`]);
  if (name === STARTER_KIT) throw new KitError([`"${STARTER_KIT}" is the built-in team's name. Pick another.`]);
  const dir = join(appDir, KITS_DIR, name);
  if (existsSync(dir)) throw new KitError([`kits/${name} already exists.`]);
  const title = name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
  const manifest: KitManifest = { name, version: "0.1.0", description: options.description ?? `${title}: what this kit adds to your team.`, teammates: `>=${teammatesVersion()}` };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, KIT_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, KIT_CODE), kitTs(name));
  writeFileSync(join(dir, "README.md"), kitReadme(title, name, options.fromStarter === true));
  if (options.fromStarter === true) {
    cpSync(starterKit().workforceDir!, join(dir, "workforce"), { recursive: true });
    const settings = readSettings(appDir);
    await writeSettings(appDir, { ...settings, disabledKits: [...new Set([...(settings.disabledKits ?? []), STARTER_KIT])].sort() });
  } else {
    const worker = join(dir, "workforce", "teams", "teammates", "workers", name);
    mkdirSync(worker, { recursive: true });
    writeFileSync(join(worker, "WORKER.md"), workerMd(title));
  }
  await writeLock(appDir, { ...readLock(appDir), [name]: { version: manifest.version, installedAt: new Date().toISOString() } });
  return dir;
}

const sha256Of = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

const kitTs = (name: string) => `import { defineKit, workforce } from "@flow-state-dev/teammates";

/**
 * What this kit adds in code, beside its workforce/ folder: an FSD kit that fills the workforce
 * kit's slots. Every contribution is optional:
 *
 * - [workforce.slots.hooks.requestStarted], requestFinished, taskSettled: blocks on every
 *   teammate's conversation.
 * - [workforce.slots.uses]: capabilities every teammate uses (context, tools, resources).
 * - install's flows: flows the kit serves, which its screens can call.
 *
 * A block is made with handler, generator, sequencer or router, all from @flow-state-dev/teammates.
 */
export default defineKit({
  name: "${name}",
  requires: [workforce],
  contributes: () => ({}),
  install: () => ({ flows: [] }),
});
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
