/**
 * An app folder's kits, loaded as a start loads them, and checked without a start.
 *
 * {@link loadKits} is the kit half of every start (`open.ts`): the kits listed, their team merged
 * and its code loaded, their screens built. {@link checkKits} runs the kit check (`check.ts`) in a
 * process of its own (`check-main.ts`): a kit's code then loads afresh each time, never from the
 * last check's module cache, and never in the server's process.
 */
import { fork } from "node:child_process";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serverExecArgv } from "../supervise.ts";
import { assembleTeam, type AssembledTeam } from "./assemble.ts";
import { listKits, type InstalledKit } from "./manifest.ts";
import { buildKitScreens, type KitScreens } from "./screens.ts";

/** What {@link loadKits} made: the kits that run, their merged team, and their screens. */
export interface LoadedKits {
  readonly installed: readonly InstalledKit[];
  readonly team: AssembledTeam;
  readonly screens: KitScreens;
}

/**
 * Load the kits of the app folder at `appDir` that aren't `disabled` into `dataDir`: merge their team
 * into `<dataDir>/team` and build their screens into `<dataDir>/screens`.
 *
 * @throws KitError as `listKits` and `assembleTeam` do.
 */
export async function loadKits(appDir: string, dataDir: string, disabled: readonly string[]): Promise<LoadedKits> {
  const installed = listKits(appDir, { disabled });
  const team = await assembleTeam(dataDir, installed);
  const screens = await buildKitScreens(installed, join(dataDir, "screens"));
  return { installed, team, screens };
}

/** What a kit check found: every problem a start would meet, and the kits in `kits/` a start would run. */
export interface KitCheck {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly kits: readonly string[];
}

/** The most a check may take: a kit whose code doesn't finish loading is a problem, not a hung tool. */
const CHECK_TIMEOUT_MS = 120_000;
/** The check's process: `check-main.ts` beside this file in a checkout, `check-main.js` in an install. */
const CHECK_MAIN = fileURLToPath(new URL(`./check-main${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/** The kit check (`check.ts`) in a process of its own, so every kit file is read afresh. Never throws for a kit's problem. */
export function checkKits(appDir: string, kits: readonly string[]): Promise<KitCheck> {
  return new Promise((resolve) => {
    let answer: KitCheck | undefined;
    const child = fork(CHECK_MAIN, [appDir, ...kits], { stdio: ["ignore", "ignore", "pipe", "ipc"], execArgv: serverExecArgv() });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)));
    const timer = setTimeout(() => child.kill("SIGKILL"), CHECK_TIMEOUT_MS);
    child.on("message", (message: KitCheck) => (answer = message));
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(answer ?? { ok: false, problems: [code === null ? `The check took longer than ${CHECK_TIMEOUT_MS / 1000} s: a kit's code didn't finish loading.` : `The check stopped before it answered: ${stderr.trim() || `exit code ${code}`}`], kits: [] });
    });
  });
}
