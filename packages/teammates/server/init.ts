/**
 * `teammates init`: a new app folder, ready to start. It writes the settings, the keys file, a
 * `.gitignore` that keeps both the keys and the app's data out of git, and the `kits/` folder a
 * person's own workers, tools, hooks and screens go in.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { ENV_FILE, envLine } from "./env-file.ts";
import { DATA_DIR, DEFAULT_MODEL, SETTINGS_FILE, writeSettings, type Settings } from "./settings.ts";

/** The folder kits live in, inside an app folder. */
const KITS_DIR = "kits";

/** What `init` asks, or takes from its flags. Every field is optional. */
export interface InitAnswers {
  readonly name?: string;
  readonly model?: string;
  readonly harness?: Settings["harness"];
  readonly workdir?: string;
  /** Keys to write to `.env.local`, by variable name. */
  readonly keys?: Readonly<Record<string, string>>;
}

/** The model a key's provider answers on by default: what `init` writes when it is given only a key. */
export const MODEL_FOR_KEY: Readonly<Record<string, string>> = {
  AI_GATEWAY_API_KEY: DEFAULT_MODEL,
  OPENAI_API_KEY: DEFAULT_MODEL,
  OPENROUTER_API_KEY: DEFAULT_MODEL,
  ANTHROPIC_API_KEY: "anthropic/claude-sonnet-5-5",
};

/**
 * The command that runs Teammates with nothing installed, as every hint the app prints spells it:
 * `npx` with the unscoped `teammates` would fetch another package.
 */
export const TEAMMATES_COMMAND = "npx @flow-state-dev/teammates";

/** A folder `init` refuses: it already holds an app, or files that aren't one. */
export class InitRefusal extends Error {}

/**
 * Make an app folder at `dir`. The folder may exist if it is empty, or holds only a `.git`. Given
 * no model, it takes the one a given key reaches, else one a key already in `env` reaches.
 *
 * @throws InitRefusal when the folder already holds an app or other files.
 * @throws Error naming a key whose value `.env.local` can't keep, before anything is written.
 */
export async function initAppFolder(dir: string, answers: InitAnswers = {}, env: NodeJS.ProcessEnv = process.env): Promise<{ readonly dir: string; readonly settings: Settings }> {
  const appDir = resolve(dir);
  if (existsSync(join(appDir, SETTINGS_FILE))) throw new InitRefusal(`${appDir} is already a Teammates app folder (it has ${SETTINGS_FILE}). Start it with: ${TEAMMATES_COMMAND} start`);
  if (existsSync(appDir)) {
    const other = readdirSync(appDir).filter((entry) => entry !== ".git" && entry !== ".DS_Store");
    if (other.length > 0) throw new InitRefusal(`${appDir} isn't empty (it holds ${other.slice(0, 3).join(", ")}${other.length > 3 ? ", …" : ""}). Pick a new folder name, such as: ${TEAMMATES_COMMAND} init my-team`);
  }
  // Every key is checked before anything is written: a refused one leaves no folder behind.
  const keyLines = Object.entries(answers.keys ?? {}).map(([key, value]) => `${envLine(key, value)}\n`);
  mkdirSync(join(appDir, KITS_DIR), { recursive: true });
  const keys = [...Object.keys(answers.keys ?? {}), ...Object.keys(MODEL_FOR_KEY).filter((key) => env[key])];
  const keyModel = keys.map((key) => MODEL_FOR_KEY[key]).find((model) => model !== undefined);
  const settings: Settings = {
    name: answers.name ?? titleOf(basename(appDir)),
    model: answers.model ?? keyModel ?? DEFAULT_MODEL,
    ...(answers.harness === undefined ? {} : { harness: answers.harness }),
    ...(answers.workdir === undefined || answers.workdir.trim() === "" ? {} : { workdir: resolve(answers.workdir) }),
  };
  await writeSettings(appDir, settings);
  await atomicWriteFile(join(appDir, ENV_FILE), ENV_TEMPLATE + keyLines.join(""), { mode: 0o600 });
  writeFileSync(join(appDir, ".gitignore"), `# The app's data and your keys stay on this machine.\n${DATA_DIR}/\n.env.local\n`);
  writeFileSync(join(appDir, KITS_DIR, "README.md"), KITS_README);
  writeFileSync(join(appDir, "README.md"), appReadme(settings.name ?? "Teammates"));
  return { dir: appDir, settings };
}

/** `my-team` as `My Team`: the name a folder gives an app that wasn't named. */
function titleOf(folder: string): string {
  const words = folder.split(/[-_\s]+/).filter((w) => w !== "");
  return words.length === 0 ? "Teammates" : words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ").slice(0, 60);
}

const ENV_TEMPLATE = `# Your keys. Teammates reads this file at start; never commit it.
#
# One model key: AI_GATEWAY_API_KEY reaches every provider, or a provider's own:
#   OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY
# Coding agents use their own sign-in, or: CURSOR_API_KEY, ANTHROPIC_API_KEY, CODEX_API_KEY
# Web search for researcher: TAVILY_API_KEY, EXA_API_KEY or BRAVE_API_KEY
# Following GitHub pull requests: GITHUB_TOKEN (else gh's sign-in is used)
`;

const KITS_README = `# Kits

Each folder here is a kit: workers, skills, tools, hooks and screens your team uses. Make one with
\`teammates kit create <name>\`, share it with \`teammates kit pack <name>\`, and install one someone
sent you with \`teammates kit add <file>\`.
`;

function appReadme(name: string): string {
  return `# ${name}

A Teammates app folder.

| File | What it is |
| --- | --- |
| \`${SETTINGS_FILE}\` | Settings: the model, the working folder, the coding agent, checks. The app's Settings screen writes it too |
| \`.env.local\` | Your keys. Never commit it |
| \`kits/\` | Your kits and the ones you installed |
| \`${DATA_DIR}/\` | What the app keeps: conversations, tasks, coding runs |

\`\`\`bash
${TEAMMATES_COMMAND} start     # open the app
${TEAMMATES_COMMAND} doctor    # check what is missing
\`\`\`
`;
}
