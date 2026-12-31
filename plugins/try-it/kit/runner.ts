/** The app each user is trying, one at a time: a fresh copy of the branch, installed, started, and gone again when it is stopped. */
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { HARNESS_BASE_PASS, harnessEnv } from "@flow-state-dev/core/harness";
import { Refused, type Run, type Setup, wordsOf } from "../ui/rules";
import { type Guarded, guarded } from "./guard";
import { pagesOf } from "./ports";
import { type Commit, copyOf } from "./project";

/** An app left running is stopped after this long. */
const LONGEST = 2 * 60 * 60_000;
const LOG = 6_000;
/** How long an app that answers without a page is given to come up with one. */
const PAGELESS = 15_000;

interface Current {
  run: Run;
  copy?: string;
  process?: Guarded;
  stopped: boolean;
  over: Promise<void>;
  timer?: NodeJS.Timeout;
}
/** By user id: a log can hold what is in a user's own files, so only they read or stop their run. */
const running = new Map<string, Current>();

export const currentRun = (user: string, folder: string): Run | null => {
  const run = running.get(user)?.run;
  return run?.folder === folder ? run : null;
};

const freePort = (): Promise<number> =>
  new Promise((done, failed) => {
    const server = createServer().once("error", failed);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
/** Colors and cursor moves, which a terminal reads and a page doesn't. */
const CONTROL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])|[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Try `commit`. What this user was running is stopped first. It answers at once; `currentRun` says how it goes. */
export async function start(user: string, about: { folder: string; taskId: string; branch: string }, commit: Commit, setup: Setup): Promise<void> {
  if (process.platform === "win32") throw new Refused("Try it doesn’t work on Windows yet.");
  await stop(user);
  const mine: Current = { run: { ...about, ...commit, step: "copying", log: "", pages: [], problem: null, at: Date.now() }, stopped: false, over: Promise.resolve() };
  running.set(user, mine);
  mine.over = go(mine, setup)
    .catch((error: unknown) => {
      if (!mine.stopped) mine.run = { ...mine.run, step: "failed", pages: [], problem: error instanceof Refused ? error.message : `The copy couldn’t be made. ${error instanceof Error ? error.message.slice(0, 300) : ""}` };
    })
    .finally(async () => {
      clearTimeout(mine.timer);
      if (mine.copy !== undefined) await rm(mine.copy, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    });
}

/** End what this user is running, with everything it started, and delete its copy. */
export async function stop(user: string): Promise<void> {
  const mine = running.get(user);
  if (mine === undefined) return;
  mine.stopped = true;
  await mine.process?.stop();
  await mine.over;
  if (running.get(user) === mine) running.delete(user);
}

async function go(mine: Current, setup: Setup): Promise<void> {
  const say = (change: Partial<Run>) => void (mine.run = { ...mine.run, ...change });
  const heard = (text: string) => say({ log: (mine.run.log + text.replace(/\r\n/g, "\n").replace(CONTROL, "")).slice(-LOG) });
  const port = await freePort();
  // The user's own programs and folders, and no key Workstation was started with.
  const env = { ...harnessEnv({ pass: [...HARNESS_BASE_PASS, "LANG", "LC_ALL", "LOGNAME"] }), PORT: String(port), BROWSER: "none" };
  await copyOf(mine.run.folder, mine.run.sha, setup.files, (copy) => (mine.copy = copy));
  const copy = mine.copy!;
  /** Start one command, unless Stop was pressed meanwhile. */
  const begin = (line: string): Guarded | undefined => {
    if (mine.stopped) return undefined;
    heard(`${mine.run.log === "" ? "" : "\n"}$ ${line}\n`);
    return (mine.process = guarded(wordsOf(line), copy, copy, env, heard));
  };

  if (setup.install !== "") {
    say({ step: "installing" });
    const code = await begin(setup.install)?.ended;
    if (mine.stopped) return;
    if (code !== 0) throw new Refused(`“${setup.install}” didn’t finish.`);
  }
  say({ step: "starting" });
  const app = begin(setup.start.replaceAll("{port}", String(port)));
  if (app === undefined) return;
  mine.timer = setTimeout(() => {
    say({ step: "failed", pages: [], problem: "It was stopped after two hours." });
    mine.stopped = true;
    void app.stop();
  }, LONGEST);
  mine.timer.unref();
  let over = false;
  const ended = app.ended.finally(() => (over = true));
  let answered: number | undefined;
  while (!over && !mine.stopped) {
    const pages = await pagesOf(app.pid, port);
    if (pages.length > 0) answered ??= Date.now();
    if (!over && !mine.stopped && (pages.some((page) => page.html) || (answered !== undefined && pages.length > 0 && Date.now() - answered > PAGELESS))) {
      say({ step: "running", pages: pages.map(({ port, on }) => ({ port, on: [...on] })) });
      break;
    }
    await Promise.race([ended, new Promise((next) => setTimeout(next, 700))]);
  }
  const was = mine.run.step;
  await ended;
  if (!mine.stopped) throw new Refused(was === "running" ? "The app stopped by itself." : `“${setup.start}” ended before the app had a page to open.`);
}
