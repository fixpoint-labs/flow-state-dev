#!/usr/bin/env node
/**
 * `teammates` — install, run and extend a Teammates app from its folder.
 *
 *     teammates init [folder] [--yes] [--model m] [--workdir path] [--harness id]
 *     teammates start [folder] [--port n] [--no-open]
 *     teammates serve [folder] [--port n] [--host h]
 *     teammates hash-password < password
 *     teammates doctor [folder]
 *
 * Every command takes the app folder as its first argument, the current folder when it is left out.
 * Bad input stops a command with exit code 2 before anything is written or listens.
 */
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, styleText, type ParseArgsOptionsConfig } from "node:util";
import { createInterface } from "node:readline/promises";
import { errorText } from "@flow-state-dev/core/helpers";
import { freePort } from "@flow-state-dev/workspace";
import { checkAppFolder } from "../server/doctor.ts";
import { initAppFolder, InitRefusal, MODEL_FOR_KEY, TEAMMATES_COMMAND, type InitAnswers } from "../server/init.ts";
import { appSettings, HARNESSES, SettingsError, SETTINGS_FILE } from "../server/settings.ts";
import { superviseServer } from "../server/supervise.ts";
import { createGateway } from "../server/gateway.ts";
import { plainHttpRefusal } from "@flow-state-dev/node/sign-in";
import { HASH_VARIABLE, makePasswordHash, readPasswordHash } from "../server/sign-in.ts";
import { packageRoot } from "../server/package-root.ts";

/** Bad arguments or a folder a command refuses. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

const HELP = `teammates — a team of AI teammates you talk to, in your own app folder

Usage:
  teammates init [folder]     Make an app folder (asks for a model key and a working folder)
  teammates start [folder]    Open the app in your browser
  teammates serve [folder]    Run it as a server others reach, behind a password (its hash in ${HASH_VARIABLE})
  teammates hash-password     Read a password on stdin and print the hash serve takes
  teammates doctor [folder]   Check what the app folder needs

Options:
  init    --yes               Ask nothing: defaults, and keys from the environment
          --model <model>     The model the team answers on
          --workdir <path>    The git checkout the team works in
          --harness <id>      The default coding agent: ${HARNESSES.join(", ")}
  start   --port <n>          The port (default: the app's port setting, 4400)
          --no-open           Don't open a browser
  serve   --port <n>          The port people reach (default: $PORT, then the app's port setting)
          --host <host>       The host to bind (default: 0.0.0.0, every interface). Off loopback it
                              needs HTTPS in front (TEAMMATES_SECURE_COOKIE=1) or TEAMMATES_ALLOW_HTTP=1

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
    case "serve":
      return serve(rest);
    case "hash-password":
      return hashPasswordCommand(rest);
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
    made = await initAppFolder(dir, asked);
  } catch (error) {
    if (error instanceof InitRefusal) throw new UsageError(error.message);
    throw error;
  }
  const where = positionals[0] === undefined ? "" : ` ${positionals[0]}`;
  process.stdout.write(`\n${styleText("green", "✓")} Made ${made.dir}\n\nNext:\n${where === "" ? "" : `  cd${where}\n`}  ${TEAMMATES_COMMAND} start\n\n`);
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
  if (!existsSync(join(dir, SETTINGS_FILE))) throw new UsageError(`${dir} is not a Teammates app folder (no ${SETTINGS_FILE}). Make one with: ${TEAMMATES_COMMAND} init my-team`);
  return dir;
}

async function start(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, {
    port: { type: "string" },
    "no-open": { type: "boolean" },
  });
  const appDir = appFolder(positionals[0]);
  if (values.port !== undefined && !/^\d+$/.test(values.port)) throw new UsageError(`--port must be a number, not "${values.port}"`);
  // Read the settings here too, so a bad file stops the command before a server process starts. Into
  // a copy: the server reads `.env.local` itself, so a restart sees the file as it is then.
  try {
    appSettings(appDir);
  } catch (error) {
    if (error instanceof SettingsError) throw new UsageError(error.message);
    throw error;
  }
  process.stdout.write(`Starting Teammates from ${appDir} …\n`);
  return superviseServer({
    appDir,
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    open: values["no-open"] !== true,
    onReady: ({ url, restart }) => {
      process.stdout.write(restart ? `${styleText("green", "✓")} Restarted at ${url}\n` : `\n  ${styleText("green", "✓")} Teammates is running at ${styleText("bold", url)}\n  Stop it with Ctrl+C.\n\n`);
    },
    onRestarting: () => process.stdout.write("Restarting to apply your change …\n"),
    onRecovered: (message) =>
      process.stdout.write(`${styleText("yellow", "!")} The change stopped Teammates from starting:\n    ${message.replace(/\n/g, "\n    ")}\n  Put the settings back as they last worked, and starting again …\n`),
  });
}

/**
 * `teammates serve`: the server on a loopback port, supervised as `start` runs it, and in front of
 * it the sign-in gateway on the public address (`gateway.ts`). The gateway listens first, showing a
 * page that reloads until the server is up, and stays up across the server's restarts.
 */
async function serve(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, { port: { type: "string" }, host: { type: "string" } });
  const appDir = appFolder(positionals[0]);
  // An empty PORT, as a host or compose file can set it, means no port was given.
  const port = values.port ?? (process.env.PORT || undefined);
  if (port !== undefined && !/^\d+$/.test(port)) throw new UsageError(`--port must be a number, not "${port}"`);
  // The password's hash and how the sign-in meets the network are the operator's call:
  // TEAMMATES_PASSWORD_HASH, TEAMMATES_SECURE_COOKIE, TEAMMATES_ALLOW_HTTP and TEAMMATES_TRUST_PROXY
  // are read only from where Teammates was started, never from `.env.local`, which anything that
  // writes the app folder can change.
  const startedWith = { ...process.env };
  // The inner server doesn't inherit the hash. This process's own /proc entry still holds it, and a
  // coding run under the same user can read it there: D8 accepts that (an offline guess at the hash).
  delete process.env[HASH_VARIABLE];
  const env = { ...startedWith };
  let settings;
  try {
    settings = appSettings(appDir, env);
  } catch (error) {
    if (error instanceof SettingsError) throw new UsageError(error.message);
    throw error;
  }
  const credential = readPasswordHash(startedWith);
  if ("problem" in credential) throw new UsageError(credential.problem);
  const host = values.host ?? "0.0.0.0";
  const refusal = plainHttpRefusal(host, {
    secureCookie: startedWith.TEAMMATES_SECURE_COOKIE === "1",
    allowHttp: startedWith.TEAMMATES_ALLOW_HTTP === "1",
    names: { secureCookie: "TEAMMATES_SECURE_COOKIE", allowHttp: "TEAMMATES_ALLOW_HTTP" },
  });
  if (refusal !== undefined) throw new UsageError(refusal);
  let target: number | undefined;
  // The cookie key is random per process (`createSignIn`'s default): a restart ends every session.
  const gateway = createGateway({
    passwordHash: () => credential.hash,
    target: () => target,
    appDir,
    name: settings.name,
    secureCookie: startedWith.TEAMMATES_SECURE_COOKIE === "1",
    trustProxy: startedWith.TEAMMATES_TRUST_PROXY === "1",
  });
  const publicPort = port === undefined ? settings.port : Number(port);
  await new Promise<void>((resolveListen, reject) => {
    gateway.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "EADDRINUSE" ? new UsageError(`Port ${publicPort} is in use. Is Teammates already serving? Pick another with --port.`) : error),
    );
    gateway.listen(publicPort, host, () => resolveListen());
  });
  const shown = `http://${host === "0.0.0.0" || host === "::" ? "localhost" : host}:${(gateway.address() as AddressInfo).port}/`;
  process.stdout.write(`Starting Teammates from ${appDir} …\n`);
  const code = await superviseServer({
    appDir,
    port: await freePort(),
    signIn: true,
    onReady: ({ port: ready, restart }) => {
      target = ready;
      process.stdout.write(
        restart
          ? `${styleText("green", "✓")} Restarted\n`
          : `\n  ${styleText("green", "✓")} Teammates is serving at ${styleText("bold", shown)}, behind a sign-in\n  Sessions end when this command restarts. Stop it with Ctrl+C.\n\n`,
      );
    },
    onRestarting: () => {
      target = undefined;
      process.stdout.write("Restarting to apply a change …\n");
    },
    onRecovered: (message) =>
      process.stdout.write(`${styleText("yellow", "!")} The change stopped Teammates from starting:\n    ${message.replace(/\n/g, "\n    ")}\n  Put the settings back as they last worked, and starting again …\n`),
  });
  // The server has stopped: end the browsers' open streams and sockets with it.
  gateway.closeAllConnections();
  await new Promise((resolveClose) => gateway.close(resolveClose));
  return code;
}

/**
 * `teammates hash-password`: read a password on stdin (its first line) and print the hash `serve`
 * takes as TEAMMATES_PASSWORD_HASH. On stdin, not as an argument, so it stays out of shell history
 * and the process list. A password under 10 characters is refused here, the one place it is seen.
 */
async function hashPasswordCommand(argv: readonly string[]): Promise<number> {
  args(argv, {});
  if (process.stdin.isTTY) process.stderr.write("Password (at least 10 characters), then Enter: ");
  let input = "";
  for await (const chunk of process.stdin) {
    input += String(chunk);
    if (input.includes("\n")) break;
  }
  const made = makePasswordHash(input.split(/\r?\n/)[0] ?? "");
  if ("problem" in made) throw new UsageError(made.problem);
  process.stdout.write(`${made.hash}\n`);
  return 0;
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
  process.stdout.write(failed === 0 ? `\nReady to start: ${TEAMMATES_COMMAND} start\n` : `\n${failed} problem${failed === 1 ? "" : "s"} to fix before it starts.\n`);
  return failed === 0 ? 0 : 1;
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
