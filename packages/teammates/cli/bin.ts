#!/usr/bin/env node
/**
 * `teammates` — install, run and extend a Teammates app from its folder.
 *
 *     teammates init [folder] [--yes] [--model m] [--workdir path] [--harness id]
 *     teammates start [folder] [--port n] [--host h] [--no-open]
 *     teammates doctor [folder]
 *
 * Every command takes the app folder as its first argument, the current folder when it is left out.
 * Bad input stops a command with exit code 2 before anything is written or listens.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, styleText, type ParseArgsOptionsConfig } from "node:util";
import { createInterface } from "node:readline/promises";
import { errorText } from "@flow-state-dev/core/helpers";
import { checkAppFolder } from "../server/doctor.ts";
import { initAppFolder, InitRefusal, MODEL_FOR_KEY, type InitAnswers } from "../server/init.ts";
import { HARNESSES, SettingsError, resolveSettings, SETTINGS_FILE } from "../server/settings.ts";
import { superviseServer } from "../server/supervise.ts";
import { loadEnvFile } from "../server/env-file.ts";
import { packageRoot } from "../server/package-root.ts";

/** Bad arguments or a folder a command refuses. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

const HELP = `teammates — a team of AI teammates you talk to, in your own app folder

Usage:
  teammates init [folder]     Make an app folder (asks for a model key and a working folder)
  teammates start [folder]    Open the app in your browser
  teammates doctor [folder]   Check what the app folder needs

Options:
  init    --yes               Ask nothing: defaults, and keys from the environment
          --model <model>     The model the team answers on
          --workdir <path>    The git checkout the team works in
          --harness <id>      The default coding agent: ${HARNESSES.join(", ")}
  start   --port <n>          The port (default: the app's port setting, 4400)
          --host <host>       The host to bind (default: 127.0.0.1)
          --no-open           Don't open a browser

The folder is the current one when it is left out.
`;

/** The package's version, for `--version`. */
function version(): string {
  return (JSON.parse(readFileSync(join(packageRoot(import.meta.url), "package.json"), "utf8")) as { version: string }).version;
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return 0;
    case "--version":
    case "-v":
      process.stdout.write(`${version()}\n`);
      return 0;
    case "init":
      return init(rest);
    case "start":
      return start(rest);
    case "doctor":
      return doctor(rest);
    default:
      throw new UsageError(`Unknown command "${command}". Run: teammates help`);
  }
}

/** `parseArgs` with its refusals as usage errors. */
function args<const T extends ParseArgsOptionsConfig>(argv: readonly string[], options: T) {
  try {
    return parseArgs({ args: [...argv], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(errorText(error));
  }
}

async function init(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, {
    yes: { type: "boolean", short: "y" },
    model: { type: "string" },
    workdir: { type: "string" },
    harness: { type: "string" },
  });
  const dir = resolve(positionals[0] ?? process.cwd());
  if (values.harness !== undefined && !(HARNESSES as readonly string[]).includes(values.harness)) throw new UsageError(`--harness must be one of ${HARNESSES.join(", ")}`);
  const answers: InitAnswers = {
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(values.workdir === undefined ? {} : { workdir: values.workdir }),
    ...(values.harness === undefined ? {} : { harness: values.harness as InitAnswers["harness"] }),
  };
  const asked = values.yes === true || !process.stdin.isTTY ? answers : await ask(answers);
  let made;
  try {
    made = initAppFolder(dir, asked);
  } catch (error) {
    if (error instanceof InitRefusal) throw new UsageError(error.message);
    throw error;
  }
  const where = positionals[0] === undefined ? "" : ` ${positionals[0]}`;
  process.stdout.write(`\n${styleText("green", "✓")} Made ${made.dir}\n\nNext:\n${where === "" ? "" : `  cd${where}\n`}  npx teammates start\n\n`);
  return 0;
}

/** The questions `init` asks at a terminal; each one Enter skips. */
async function ask(given: InitAnswers): Promise<InitAnswers> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    process.stdout.write(`\n${styleText("bold", "Set up a Teammates app")}\n\n`);
    const present = Object.keys(MODEL_FOR_KEY).filter((key) => process.env[key]);
    let keys: Record<string, string> = {};
    if (present.length > 0) {
      process.stdout.write(`Model key: ${present.join(", ")} found in your environment.\n`);
    } else {
      process.stdout.write("The team needs one model key. AI_GATEWAY_API_KEY (Vercel AI Gateway) reaches every provider;\nOPENAI_API_KEY or ANTHROPIC_API_KEY reach one. It is saved to .env.local in the app folder.\n");
      const choices = Object.keys(MODEL_FOR_KEY);
      choices.forEach((key, i) => process.stdout.write(`  ${i + 1}. ${key}\n`));
      const pick = (await rl.question("Which key? [1] ")).trim();
      const name = choices[Number(pick === "" ? "1" : pick) - 1];
      if (name !== undefined) {
        const value = (await rl.question(`${name}: `)).trim();
        if (value !== "") keys = { [name]: value };
      }
    }
    const workdir = given.workdir ?? ((await rl.question("\nThe git checkout the team works in (Enter: a workspace the app keeps): ")).trim() || undefined);
    return { ...given, ...(workdir === undefined ? {} : { workdir }), keys };
  } finally {
    rl.close();
  }
}

/** The app folder a command runs on, refused when it has no settings file. */
function appFolder(positional: string | undefined): string {
  const dir = resolve(positional ?? process.cwd());
  if (!existsSync(join(dir, SETTINGS_FILE))) throw new UsageError(`${dir} is not a Teammates app folder (no ${SETTINGS_FILE}). Make one with: teammates init my-team`);
  return dir;
}

async function start(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, {
    port: { type: "string" },
    host: { type: "string" },
    "no-open": { type: "boolean" },
    "allow-unauthenticated": { type: "boolean" },
  });
  const appDir = appFolder(positionals[0]);
  if (values.port !== undefined && !/^\d+$/.test(values.port)) throw new UsageError(`--port must be a number, not "${values.port}"`);
  // Read the settings here too, so a bad file stops the command before a server process starts.
  loadEnvFile(appDir);
  try {
    resolveSettings(appDir);
  } catch (error) {
    if (error instanceof SettingsError) throw new UsageError(error.message);
    throw error;
  }
  process.stdout.write(`Starting Teammates from ${appDir} …\n`);
  return superviseServer({
    appDir,
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    ...(values["allow-unauthenticated"] === true ? { allowUnauthenticated: true } : {}),
    onReady: ({ url, restart }) => {
      process.stdout.write(restart ? `${styleText("green", "✓")} Restarted at ${url}\n` : `\n  ${styleText("green", "✓")} Teammates is running at ${styleText("bold", url)}\n  Stop it with Ctrl+C.\n\n`);
      if (!restart && values["no-open"] !== true) openBrowser(url);
    },
    onRestarting: () => process.stdout.write("Restarting to apply your change …\n"),
  });
}

async function doctor(argv: readonly string[]): Promise<number> {
  const { positionals } = args(argv, {});
  const appDir = resolve(positionals[0] ?? process.cwd());
  const checks = await checkAppFolder(appDir);
  const mark = { ok: styleText("green", "✓"), off: styleText("dim", "–"), warn: styleText("yellow", "!"), fail: styleText("red", "✗") };
  for (const check of checks) {
    process.stdout.write(`${mark[check.status]} ${styleText("bold", check.name)}: ${check.detail}\n`);
    if (check.fix !== undefined && check.status !== "ok" && check.status !== "off") process.stdout.write(`    ${check.fix}\n`);
  }
  const failed = checks.filter((c) => c.status === "fail").length;
  process.stdout.write(failed === 0 ? `\nReady to start: teammates start\n` : `\n${failed} problem${failed === 1 ? "" : "s"} to fix before it starts.\n`);
  return failed === 0 ? 0 : 1;
}

/** Open `url` in the person's browser, quietly doing nothing where there is none. */
function openBrowser(url: string): void {
  const [command, ...rest] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  try {
    spawn(command!, [...rest, url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    // No browser to open: the banner says the address.
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${styleText("red", "Error:")} ${errorText(error)}\n`);
    process.exitCode = error instanceof UsageError ? EXIT_USAGE : 1;
  },
);
