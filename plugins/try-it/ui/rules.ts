/** The plugin's rules, with nothing imported: the server decides with them, and the screen says the same before it asks. */

/** A refusal in words for the user. */
export class Refused extends Error {}

/** How the user's project starts. */
export interface Setup {
  /** Run once in each fresh copy, such as `pnpm install`. Empty: nothing to install. */
  readonly install: string;
  /** Starts the app and keeps running. */
  readonly start: string;
  /** Files git doesn't hold that the app needs, such as `.env.local`, copied from the user's folder. */
  readonly files: readonly string[];
}

const OPERATOR = /&&|\|\||[|;&<>`\n\r]|\$\(/;
/** A command's words, quotes read. There is no shell, so a line only a shell would read is refused. */
export function wordsOf(line: string): [string, ...string[]] {
  if (OPERATOR.test(line)) throw new Refused("Write one command, without &&, |, ; or >. For more steps, make a script in your project and name that.");
  const words = [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, (_all, double?: string, single?: string) => double ?? single ?? ""));
  if (/["']/.test(line.replace(/"[^"]*"|'[^']*'/g, ""))) throw new Refused("A quote in that command is never closed.");
  if (words.length === 0) throw new Refused("Say which command starts the app.");
  return words as [string, ...string[]];
}

/** A setup as it is kept, or a refusal in words. */
export function checked(setup: Setup): Setup {
  const [install, start] = [setup.install.trim(), setup.start.trim()];
  wordsOf(start);
  if (install !== "") wordsOf(install);
  const files = [...new Set(setup.files.map((file) => file.trim().replace(/^\.\//, "")).filter((file) => file !== ""))];
  for (const file of files) if (/^[/\\~]|^[a-z]:|\\/i.test(file) || file.split("/").some((part) => part === "" || part === "." || part === ".." || part.toLowerCase() === ".git")) throw new Refused(`Name a file inside your project, not ${file}.`);
  return { install, start, files };
}

/** What a project of this shape usually starts with. `scripts` are its package's, `names` the files at its top. */
export function guess(scripts: Readonly<Record<string, unknown>>, names: readonly string[]): Setup {
  const has = (name: string) => names.includes(name);
  if (!has("package.json")) return { install: "", start: "", files: [] };
  const [tool, install] = has("pnpm-lock.yaml") ? ["pnpm", "pnpm install --frozen-lockfile"] : has("yarn.lock") ? ["yarn", "yarn install"] : has("bun.lock") || has("bun.lockb") ? ["bun", "bun install"] : ["npm", has("package-lock.json") ? "npm ci" : "npm install"];
  const script = ["dev", "start", "serve"].find((name) => typeof scripts[name] === "string");
  return { install, start: script === undefined ? "" : `${tool} run ${script}`, files: [".env", ".env.local"].filter(has) };
}

/** `copying`, `installing` and `starting` are on the way; `running` has a page to open. */
export type Step = "copying" | "installing" | "starting" | "running" | "failed";
export const isLive = (step: Step): boolean => step !== "failed";

/** Whether a page's host name is the computer it is open on. */
const HERE = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/;
/**
 * The address to open an app of this computer at, from a page open on `host`. A browser sends a site's
 * cookies to every port of the same name, so the app gets another name than Workstation has: it is never
 * handed Workstation's sign-in. Undefined when the page is open on another computer, where no address works.
 */
export function addressFor(host: string, port: number, on: readonly string[]): string | undefined {
  if (!HERE.test(host)) return undefined;
  const name = host === "localhost" ? (on[0] ?? "127.0.0.1") : "localhost";
  return `http://${name}:${port}/`;
}

/** One try, from the press to its end. A stopped one is gone; a failed one stays to be read. */
export interface Run {
  readonly folder: string;
  readonly taskId: string;
  readonly branch: string;
  /** The commit that runs. */
  readonly sha: string;
  readonly subject: string;
  readonly step: Step;
  /** The end of what the commands printed. */
  readonly log: string;
  /** Where the app answers, the best first. */
  readonly pages: readonly { readonly port: number; readonly on: readonly string[] }[];
  readonly problem: string | null;
  readonly at: number;
}
