/**
 * A kit's `kit.json`, and the kits an app folder holds: the built-in starter team, then each
 * folder under `kits/`. A kit is a folder; what it adds is its `workforce/` tree (workers, skills,
 * packages, blocks), its optional `kit.ts` (hooks, capabilities, flows) and `components.tsx`
 * (screens), and a `README.md` the Kits screen shows.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import semver from "semver";
import { z } from "zod";
import { packageRoot } from "../package-root.ts";

/** A kit's manifest file. */
export const KIT_FILE = "kit.json";
/** The extension of a packed kit, the file you send. */
export const KIT_EXTENSION = ".teammates-kit";
/** The folder, in an app folder, that holds its kits. */
export const KITS_DIR = "kits";
/** The built-in kit that is the team Teammates starts with. Its name is reserved. */
export const STARTER_KIT = "starter";
/** A kit's code and screens, at its root. */
export const KIT_CODE = "kit.ts";
export const KIT_SCREENS = "components.tsx";

/** A kit's name: what its folder is called, and what `kit remove` takes. */
export const kitNameSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "use lowercase letters, digits and single hyphens, such as daily-standup")
  .max(48);

/** `kit.json`. Unknown keys are refused by name. */
export const kitManifestSchema = z
  .object({
    $schema: z.string().optional(),
    name: kitNameSchema.describe("The kit's name, the same as its folder's."),
    version: z.string().refine((v) => semver.valid(v) !== null, "use a version such as 0.1.0").describe("The kit's version. A higher one installs as an upgrade."),
    description: z.string().trim().min(1).max(200).describe("One line on what the kit adds."),
    author: z.string().trim().min(1).optional().describe("Who made it."),
    homepage: z.string().url().optional().describe("Where to read more."),
    teammates: z
      .string()
      .refine((r) => semver.validRange(r) !== null, "use a version range such as >=0.1.0")
      .optional()
      .describe("The Teammates versions the kit runs on."),
  })
  .strict();

/** `kit.json`, as written. */
export type KitManifest = z.infer<typeof kitManifestSchema>;

/** A kit an app folder holds, and the files it adds. */
export interface InstalledKit {
  readonly manifest: KitManifest;
  /** The kit's folder. */
  readonly dir: string;
  /** Whether it ships with Teammates (the starter team), rather than sitting in `kits/`. */
  readonly builtIn: boolean;
  /** Its `workforce/` tree, when it has one. */
  readonly workforceDir: string | undefined;
  /** Its `kit.ts`, when it has one. */
  readonly codeFile: string | undefined;
  /** Its `components.tsx`, when it has one. */
  readonly screensFile: string | undefined;
  /** Its `README.md`, when it has one. */
  readonly readmeFile: string | undefined;
}

/** A kit that doesn't read, or kits that can't go together: every problem, each naming its file. */
export class KitError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.length === 1 ? problems[0]! : `${problems.length} problems with the kits:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "KitError";
  }
}

/**
 * Every file under `dir`, by its path there with `/` separators, skipping hidden entries,
 * `node_modules` and the names in `skip`. A link is refused: a kit that reaches outside its own
 * folder could read anything on the machine into the team, or into the file you send.
 *
 * @throws KitError naming the first link it meets.
 */
export function walkKit(dir: string, skip: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      if (name.startsWith(".") || name === "node_modules" || skip.has(name)) continue;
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

/** The version of this copy of Teammates. */
export function teammatesVersion(): string {
  return (JSON.parse(readFileSync(join(packageRoot(import.meta.url), "package.json"), "utf8")) as { version: string }).version;
}

/** Read and check the `kit.json` in `dir`. @throws KitError naming the file and every problem. */
function readKitManifest(dir: string): KitManifest {
  const file = join(dir, KIT_FILE);
  if (!existsSync(file)) throw new KitError([`${dir} has no ${KIT_FILE}, so it isn't a kit. Add one (teammates kit create makes a kit with it), or remove the folder.`]);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new KitError([`${file} is not JSON: ${(error as Error).message}`]);
  }
  const parsed = kitManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new KitError(
      parsed.error.issues.map((issue) =>
        issue.code === "unrecognized_keys"
          ? `${file}: ${issue.keys.map((k) => `"${k}"`).join(", ")} ${issue.keys.length === 1 ? "is not a kit.json key" : "are not kit.json keys"}`
          : `${file}: "${issue.path.join(".")}": ${issue.message}`,
      ),
    );
  }
  return parsed.data;
}

/** Why `manifest` doesn't run on this Teammates, or `undefined` when it does. */
export function versionProblem(manifest: KitManifest, version = teammatesVersion()): string | undefined {
  if (manifest.teammates === undefined || semver.satisfies(version, manifest.teammates, { includePrerelease: true })) return undefined;
  return `kit "${manifest.name}" runs on Teammates ${manifest.teammates}, and this is ${version}. Update Teammates, or install a version of the kit made for this one.`;
}

/** The kit folder at `dir`: its manifest, and which of a kit's files it has. */
export function kitAt(dir: string, builtIn = false): InstalledKit {
  const has = (name: string) => (existsSync(join(dir, name)) ? join(dir, name) : undefined);
  return { manifest: readKitManifest(dir), dir, builtIn, workforceDir: has("workforce"), codeFile: has(KIT_CODE), screensFile: has(KIT_SCREENS), readmeFile: has("README.md") };
}

/** The built-in starter team: the `workforce/` tree that ships with Teammates. */
export function starterKit(): InstalledKit {
  const root = packageRoot(import.meta.url);
  return {
    manifest: { name: STARTER_KIT, version: teammatesVersion(), description: "The team Teammates starts with: a lead who runs the work, a researcher, a writer, a coder, and Kit Builder, who builds kits." },
    dir: root,
    builtIn: true,
    workforceDir: join(root, "workforce"),
    codeFile: undefined,
    screensFile: undefined,
    readmeFile: undefined,
  };
}

/** A folder in `kits/` that isn't a kit Teammates can run, and why: what a lenient {@link listKits} lists in its place. */
export interface UnreadableKit {
  readonly name: string;
  readonly dir: string;
  readonly problem: string;
}

/** Which kits {@link listKits} lists. */
export interface ListKitsOptions {
  /** Kits not listed, unread: `starter` for the built-in team, or a folder's name. */
  readonly disabled?: readonly string[];
  /** List a folder that isn't a kit as an {@link UnreadableKit} in its place, rather than throwing. */
  readonly lenient?: boolean;
}

/**
 * The kits in the app folder at `appDir`: the starter team first, then each folder under `kits/` by
 * name. Files in `kits/` (its README, the lock file), hidden entries and the `disabled` kits are
 * skipped, so a kit that breaks the start can be turned off unread.
 *
 * @throws KitError naming every folder that isn't a kit, whose name isn't its folder's, or that
 *   takes the starter's name; unless `lenient`.
 */
export function listKits(appDir: string, options?: ListKitsOptions & { lenient?: false }): InstalledKit[];
export function listKits(appDir: string, options: ListKitsOptions & { lenient: true }): (InstalledKit | UnreadableKit)[];
export function listKits(appDir: string, { disabled = [], lenient = false }: ListKitsOptions = {}): (InstalledKit | UnreadableKit)[] {
  const kits: (InstalledKit | UnreadableKit)[] = disabled.includes(STARTER_KIT) ? [] : [starterKit()];
  const root = join(appDir, KITS_DIR);
  if (!existsSync(root)) return kits;
  const problems: string[] = [];
  for (const entry of readdirSync(root).sort()) {
    const dir = join(root, entry);
    if (entry.startsWith(".") || !lstatSync(dir).isDirectory() || disabled.includes(entry)) continue;
    const found: string[] = [];
    try {
      const kit = kitAt(dir);
      if (kit.manifest.name !== entry) found.push(`${join(dir, KIT_FILE)}: its name is "${kit.manifest.name}" but its folder is kits/${entry}. A kit's folder takes its name.`);
      else if (entry === STARTER_KIT) found.push(`kits/${STARTER_KIT}: "${STARTER_KIT}" is the built-in team's name. Rename the kit.`);
      else kits.push(kit);
    } catch (error) {
      if (error instanceof KitError) found.push(...error.problems);
      else throw error;
    }
    if (found.length === 0) continue;
    if (lenient) kits.push({ name: entry, dir, problem: found.join("; ") });
    else problems.push(...found);
  }
  if (problems.length > 0) throw new KitError(problems);
  return kits;
}
