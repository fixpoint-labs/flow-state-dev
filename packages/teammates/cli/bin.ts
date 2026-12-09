#!/usr/bin/env node
/**
 * `teammates` — install, run and extend a Teammates app from its folder.
 *
 *     teammates init [folder] [--yes] [--model m] [--workdir path] [--harness id]
 *     teammates start [folder] [--port n] [--host h] [--no-open]
 *     teammates serve [folder] [--port n] [--host h]
 *     teammates doctor [folder] [--json]
 *     teammates kit create|pack|add|remove|enable|disable|list …
 *
 * Every command takes the app folder as its first argument, the current folder when it is left out.
 * Bad input stops a command with exit code 2 before anything is written or listens.
 */
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, styleText, type ParseArgsOptionsConfig } from "node:util";
import { createInterface } from "node:readline/promises";
import semver from "semver";
import { errorText } from "@flow-state-dev/core/helpers";
import { checkAppFolder } from "../server/doctor.ts";
import { initAppFolder, InitRefusal, MODEL_FOR_KEY, type InitAnswers } from "../server/init.ts";
import { HARNESSES, SettingsError, resolveSettings, SETTINGS_FILE } from "../server/settings.ts";
import { superviseServer, type StartMessage } from "../server/supervise.ts";
import { createGateway } from "../server/gateway.ts";
import { PASSWORD_VARIABLE, readPassword, signInSecret } from "../server/sign-in.ts";
import { loadEnvFile } from "../server/env-file.ts";
import { packageRoot } from "../server/package-root.ts";
import { KitError, KIT_EXTENSION } from "../server/kits/manifest.ts";
import { createKit, inspectKitFile, installKitFile, packKit, removeKit, type KitContents } from "../server/kits/share.ts";
import { adminKits, setKitEnabled } from "../server/admin-ops.ts";

/** Bad arguments or a folder a command refuses. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

const HELP = `teammates — a team of AI teammates you talk to, in your own app folder

Usage:
  teammates init [folder]     Make an app folder (asks for a model key and a working folder)
  teammates start [folder]    Open the app in your browser
  teammates serve [folder]    Run it as a server others reach, behind a password (${PASSWORD_VARIABLE})
  teammates doctor [folder]   Check what the app folder needs (--json: the checks as JSON)

Kits (run in an app folder, or pass --app <folder>):
  teammates kit create <name>     Make a kit in kits/<name> (--from-starter: a copy of the starter team to change)
  teammates kit pack <name>       Pack it into a ${KIT_EXTENSION} file to send to a friend
  teammates kit add <file>        Install a ${KIT_EXTENSION} file (asks first; --yes doesn't)
  teammates kit remove <name>     Remove a kit
  teammates kit disable <name>    Stop running a kit, keeping it (enable runs it again)
  teammates kit list              List the app's kits, on and off

Options:
  init    --yes               Ask nothing: defaults, and keys from the environment
          --model <model>     The model the team answers on
          --workdir <path>    The git checkout the team works in
          --harness <id>      The default coding agent: ${HARNESSES.join(", ")}
  start   --port <n>          The port (default: the app's port setting, 4400)
          --host <host>       The host to bind (default: 127.0.0.1)
          --no-open           Don't open a browser
  serve   --port <n>          The port people reach (default: $PORT, then the app's port setting)
          --host <host>       The host to bind (default: 0.0.0.0, every interface)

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
    case "doctor":
      return doctor(rest);
    case "kit":
      return kit(rest);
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
  // Read the settings here too, so a bad file stops the command before a server process starts. On a
  // copy of the environment: the server reads .env.local itself, so a key changed in Settings applies
  // on a restart, and a key from the file isn't taken for one set where Teammates was started.
  const env = { ...process.env };
  loadEnvFile(appDir, env);
  try {
    resolveSettings(appDir, env);
  } catch (error) {
    if (error instanceof SettingsError) throw new UsageError(error.message);
    throw error;
  }
  process.stdout.write(`Starting Teammates from ${appDir} …\n`);
  // Started by an app over an IPC channel (the Mac app): it hears what the terminal reads, and its
  // going away stops the server, so nothing is left holding the port.
  const tell = (message: StartMessage) => process.send?.(message);
  const parentGone = () => process.kill(process.pid, "SIGTERM");
  process.once("disconnect", parentGone);
  const code = await superviseServer({
    appDir,
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    ...(values["allow-unauthenticated"] === true ? { allowUnauthenticated: true } : {}),
    onReady: ({ url, restart }) => {
      process.stdout.write(restart ? `${styleText("green", "✓")} Restarted at ${url}\n` : `\n  ${styleText("green", "✓")} Teammates is running at ${styleText("bold", url)}\n  Stop it with Ctrl+C.\n\n`);
      tell({ type: "ready", url, restart });
      if (!restart && values["no-open"] !== true) openBrowser(url);
    },
    onRestarting: () => {
      process.stdout.write("Restarting to apply your change …\n");
      tell({ type: "restarting" });
    },
    onRecovered: (message) => {
      process.stdout.write(`${styleText("yellow", "!")} The change stopped Teammates from starting:\n    ${message.replace(/\n/g, "\n    ")}\n  Put the settings back as they last worked, turned off any kit added since, and starting again …\n`);
      tell({ type: "recovered", message });
    },
  });
  // An open channel would keep this process alive after the server has stopped.
  process.off("disconnect", parentGone);
  if (process.connected) process.disconnect();
  return code;
}

/**
 * `teammates serve`: the server on a loopback port, supervised as `start` runs it, and in front of
 * it the sign-in gateway on the public address (`gateway.ts`). The gateway listens first, showing a
 * page that reloads until the server is up, and stays up across the server's restarts.
 */
async function serve(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, { port: { type: "string" }, host: { type: "string" } });
  const appDir = appFolder(positionals[0]);
  const port = values.port ?? process.env.PORT;
  if (port !== undefined && !/^\d+$/.test(port)) throw new UsageError(`--port must be a number, not "${port}"`);
  const env = { ...process.env };
  loadEnvFile(appDir, env);
  let settings;
  try {
    settings = resolveSettings(appDir, env);
  } catch (error) {
    if (error instanceof SettingsError) throw new UsageError(error.message);
    throw error;
  }
  const first = readPassword(appDir);
  if ("problem" in first) throw new UsageError(first.problem);
  let password = first.password;
  let target: number | undefined;
  const gateway = createGateway({
    password: () => password,
    secret: signInSecret(settings.dataDir),
    target: () => target,
    name: settings.name,
    secureCookie: env.TEAMMATES_SECURE_COOKIE === "1",
  });
  const host = values.host ?? "0.0.0.0";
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
    host: "127.0.0.1",
    port: await freePort(),
    signIn: true,
    onReady: ({ port: ready, restart }) => {
      // A new password in .env.local applies with the restart; one that can't be used keeps the last.
      const again = readPassword(appDir);
      if ("password" in again) password = again.password;
      else process.stdout.write(`${styleText("yellow", "!")} ${again.problem} The sign-in keeps the password it had.\n`);
      target = ready;
      process.stdout.write(restart ? `${styleText("green", "✓")} Restarted\n` : `\n  ${styleText("green", "✓")} Teammates is serving at ${styleText("bold", shown)}, behind a sign-in\n  Stop it with Ctrl+C.\n\n`);
    },
    onRestarting: () => {
      target = undefined;
      process.stdout.write("Restarting to apply a change …\n");
    },
    onRecovered: (message) =>
      process.stdout.write(`${styleText("yellow", "!")} The change stopped Teammates from starting:\n    ${message.replace(/\n/g, "\n    ")}\n  Put the settings back as they last worked, turned off any kit added since, and starting again …\n`),
  });
  // The server has stopped: end the browsers' open streams and sockets with it.
  gateway.closeAllConnections();
  await new Promise((resolveClose) => gateway.close(resolveClose));
  return code;
}

/** A port free on loopback now, for the server behind the gateway. */
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolvePort(port));
    });
  });
}

async function doctor(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, { json: { type: "boolean" } });
  const appDir = resolve(positionals[0] ?? process.cwd());
  const checks = await checkAppFolder(appDir);
  const failed = checks.filter((c) => c.status === "fail").length;
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify(checks)}\n`);
    return failed === 0 ? 0 : 1;
  }
  const mark = { ok: styleText("green", "✓"), off: styleText("dim", "–"), warn: styleText("yellow", "!"), fail: styleText("red", "✗") };
  for (const check of checks) {
    process.stdout.write(`${mark[check.status]} ${styleText("bold", check.name)}: ${check.detail}\n`);
    if (check.fix !== undefined && check.status !== "ok" && check.status !== "off") process.stdout.write(`    ${check.fix}\n`);
  }
  process.stdout.write(failed === 0 ? `\nReady to start: teammates start\n` : `\n${failed} problem${failed === 1 ? "" : "s"} to fix before it starts.\n`);
  return failed === 0 ? 0 : 1;
}

async function kit(argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  const { values, positionals } = args(rest, { app: { type: "string" }, yes: { type: "boolean", short: "y" }, "from-starter": { type: "boolean" }, out: { type: "string" } });
  const appDir = appFolder(values.app);
  const [target] = positionals;
  const need = (what: string) => {
    if (target === undefined) throw new UsageError(`teammates kit ${sub} needs ${what}.`);
    return target;
  };
  try {
    switch (sub) {
      case "create": {
        const dir = createKit(appDir, need("a name, such as daily-standup"), { fromStarter: values["from-starter"] === true });
        process.stdout.write(`${styleText("green", "✓")} Made ${dir}\n${values["from-starter"] === true ? "  The starter team is now this kit's: change it there. starterTeam is off in teammates.json.\n" : ""}  Restart Teammates to run it. Share it with: teammates kit pack ${target}\n`);
        return 0;
      }
      case "pack": {
        const packed = await packKit(appDir, need("the kit's name"), resolve(values.out ?? process.cwd()));
        process.stdout.write(`${styleText("green", "✓")} Packed ${packed.manifest.name} ${packed.manifest.version}: ${packed.file}\n  ${packed.files.length} files · sha256 ${packed.sha256}\n  Send it; it installs with: teammates kit add ${packed.file.split(/[\\/]/).pop()}\n`);
        return 0;
      }
      case "add": {
        const info = await inspectKitFile(appDir, resolve(need(`a ${KIT_EXTENSION} file`)));
        const { manifest } = info;
        const was = info.replaces;
        const [verb, done] = was === undefined ? ["Install", "Installed"] : semver.gt(manifest.version, was.version) ? ["Upgrade", "Upgraded"] : semver.lt(manifest.version, was.version) ? ["Downgrade", "Downgraded"] : ["Reinstall", "Reinstalled"];
        process.stdout.write(`\n${styleText("bold", `${manifest.name} ${was === undefined ? manifest.version : `${was.version} → ${manifest.version}`}`)}${manifest.author === undefined ? "" : ` by ${manifest.author}`}\n  ${manifest.description}\n${describeContents(info.contents)}`);
        if (was !== undefined) process.stdout.write(`\n  It replaces the ${manifest.name} installed in kits/${manifest.name}, code included.\n`);
        if (was !== undefined && was.author !== manifest.author) process.stdout.write(`  ${styleText("yellow", "!")} The installed ${manifest.name} says it is by ${was.author ?? "no one"}; this file says ${manifest.author ?? "no one"}. Install it only if you know why.\n`);
        if (info.contents.code || info.contents.blocks.length > 0) process.stdout.write(`\n  ${styleText("yellow", "!")} This kit runs code on this machine, with your permissions. Install kits only from people you trust.\n`);
        process.stdout.write(`  sha256 ${info.sha256}\n\n`);
        if (values.yes !== true) {
          if (!process.stdin.isTTY) throw new UsageError("Pass --yes to install without being asked.");
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          const answer = (await rl.question(`${verb} it? [y/N] `)).trim().toLowerCase();
          rl.close();
          if (answer !== "y" && answer !== "yes") return 1;
        }
        await installKitFile(appDir, info.file);
        process.stdout.write(`${styleText("green", "✓")} ${done} ${manifest.name} in kits/${manifest.name}. Restart Teammates to run it.\n`);
        return 0;
      }
      case "remove":
        removeKit(appDir, need("the kit's name"));
        process.stdout.write(`${styleText("green", "✓")} Removed ${target}. Restart Teammates to stop running it.\n`);
        return 0;
      case "enable":
      case "disable": {
        const on = sub === "enable";
        setKitEnabled(appDir, need("the kit's name"), on);
        process.stdout.write(`${styleText("green", "✓")} ${target} is ${on ? "on" : "off"}. Restart Teammates to ${on ? "run" : "stop running"} it.\n`);
        return 0;
      }
      case "list": {
        for (const k of adminKits(appDir)) {
          const from = k.builtIn ? "built in" : k.installed?.sha256 ? `installed ${k.installed.at.slice(0, 10)}` : "made here";
          const state = k.problem !== null ? styleText("red", `can't run: ${k.problem}`) : k.enabled ? "" : styleText("yellow", "off");
          process.stdout.write(`${styleText("bold", k.name)} ${k.manifest?.version ?? ""}  ${styleText("dim", from)}  ${state}\n${k.manifest === null ? "" : `  ${k.manifest.description}\n`}`);
        }
        return 0;
      }
      default:
        throw new UsageError(`Unknown kit command "${sub ?? ""}". It is one of create, pack, add, remove, enable, disable, list.`);
    }
  } catch (error) {
    if (error instanceof KitError) throw new UsageError(error.message);
    throw error;
  }
}

/** What a kit adds, one line a kind. */
function describeContents(c: KitContents): string {
  const line = (label: string, names: readonly string[]) => (names.length === 0 ? "" : `  ${label}: ${names.join(", ")}\n`);
  return [
    line("Teams", c.teams),
    line("Workers", c.workers),
    line("Skills", c.skills),
    line("Tools", c.blocks),
    c.code ? "  Code: kit.ts (hooks, capabilities, flows)\n" : "",
    c.screens ? "  Screens: components.tsx\n" : "",
  ].join("");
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
