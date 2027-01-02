/**
 * Driving `fsdev run` and reading back what it captured.
 *
 * `fsdev run --capture <path>` writes `{ command, events, result }`. Reading it
 * correctly has one non-obvious rule, stated in the README (technique #4) and
 * previously ignored by both runners that consumed a capture:
 *
 *   TAKE THE LATEST SNAPSHOT OF EACH ITEM, NOT THE FIRST.
 *
 * Streamed assistant text is checkpointed into later item snapshots
 * (`content.delta` is not persisted as its own event), so filtering for
 * `item_added` and taking `e.item` yields the FIRST snapshot — which for a
 * streamed message is usually empty. Grading that produces a false FAIL. Both
 * capture-reading goals hedged around it by also grading `result.output`, which
 * masked the bug rather than fixing it. `readCapture` reduces by `item.id`
 * keeping the last snapshot, once, for everyone.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { intentFreeEnv } from "./env.mts";
import { onClosed, stopProcessGroup } from "./server.mts";

/** The `{ command, events, result }` document `fsdev run --capture` writes. */
export interface CaptureFile {
  command?: unknown;
  events?: CaptureEvent[];
  result?: CaptureResult;
}

/** One streamed event. Any event carrying an `item` contributes a snapshot. */
export interface CaptureEvent {
  type?: string;
  item?: CapturedItem;
  [key: string]: unknown;
}

/** An item snapshot. Shapes vary by item type; goals narrow as they need. */
export interface CapturedItem {
  id?: string;
  type?: string;
  role?: string;
  content?: unknown;
  text?: unknown;
  component?: string;
  [key: string]: unknown;
}

/** The action's terminal result. */
export interface CaptureResult {
  success?: boolean;
  output?: unknown;
  error?: unknown;
  [key: string]: unknown;
}

/** A parsed capture: the raw document plus the reconstructed final item list. */
export interface ParsedCapture {
  raw: CaptureFile;
  result: CaptureResult;
  /** Final state of each item — latest snapshot per id, in first-seen order. */
  items: CapturedItem[];
}

/** Options for {@link runFsdev}. */
export interface RunFsdevOptions {
  /** cwd for the child. `fsdev` config search is cwd-only, so this must be the app dir. */
  app: string;
  flow: string;
  action: string;
  /**
   * Serialized to JSON and handed over as `--input-file`. Omit for actions
   * taking no input (sends `{}`). Any string survives, quotes and newlines
   * included; see {@link runFsdev}.
   */
  input?: unknown;
  /** `--model`. Omit to let the app's intent ladder decide (and record what ran). */
  model?: string;
  /** `--session`. */
  session?: string;
  /** `--capture` target path. */
  capture?: string;
  /** `--quiet`. */
  quiet?: boolean;
  /** `--config`: load this fsdev config instead of the one in `app`. */
  config?: string;
  /** Extra env for the child, merged over the parent's. */
  env?: Record<string, string>;
  /** Suppress child stdio (default false — goals show the run). */
  silent?: boolean;
  /**
   * Strip `FSDEV_DEFAULT_MODEL` / `FSDEV_INTENT_*` before invoking. Default
   * FALSE — deliberately the OPPOSITE of {@link runHarness}'s `keepIntents`.
   *
   * The two defaults differ because the two children differ. A harness builds
   * its OWN bare resolver, which throws if the ladder is pinned, so stripping is
   * the safe default there. `fsdev run` drives a real APP, whose configured
   * intent ladder is exactly what most goals mean to exercise — stripping by
   * default would silently change the model under test.
   *
   * Set this true only for a goal that shells out to an app expected to run
   * ladder-free. And note the inverse hazard: if the goal ALSO called
   * `stripIntentOverrides()` in-process, the child inherits that stripped parent
   * env regardless of this flag — copy the overrides before the strip and pass
   * them back through `env`.
   */
  stripIntents?: boolean;
}

/**
 * Run one `fsdev run <flow> <action>` and return its exit code.
 *
 * Returns rather than throws: a non-zero exit is data for several goals (a
 * clean refusal at a gate is a PASS for `gate-non-equity`), so the caller
 * decides what it means. This replaces five near-identical local `fsdev()`
 * wrappers that each re-derived the exit code from the thrown error.
 *
 * The input goes through a temp file, never inline `-i '<json>'`: pnpm re-quotes
 * the args into a shell command line for the app's `fsdev` script, and that
 * relay does not round-trip every string on every pnpm version (the pinned one
 * doubles each backslash, so a `"` in the input fails `JSON.parse`). A path has
 * nothing to corrupt. `goals/scripts/check-run-fsdev-input.mts` guards this.
 */
export function runFsdev(options: RunFsdevOptions): number {
  const inputDir = mkdtempSync(join(tmpdir(), "fsdev-input-"));
  const inputFile = join(inputDir, "input.json");
  writeFileSync(inputFile, JSON.stringify(options.input ?? {}));

  const args = ["fsdev", "run", options.flow, options.action];
  args.push("--input-file", inputFile);
  if (options.model !== undefined) args.push("--model", options.model);
  if (options.session !== undefined) args.push("--session", options.session);
  if (options.capture !== undefined) args.push("--capture", options.capture);
  if (options.quiet === true) args.push("--quiet");
  if (options.config !== undefined) args.push("--config", options.config);

  try {
    const base =
      options.stripIntents === true
        ? intentFreeEnv(process.env)
        : (process.env as Record<string, string>);
    execFileSync("pnpm", args, {
      cwd: options.app,
      stdio: options.silent === true ? "ignore" : "inherit",
      env: options.env ? { ...base, ...options.env } : base,
    });
    return 0;
  } catch (err) {
    const status = (err as { status?: number }).status;
    return typeof status === "number" ? status : 1;
  } finally {
    rmSync(inputDir, { recursive: true, force: true });
  }
}

/** What a {@link startFsdev} run came to. */
export interface FsdevTurn {
  exit: number | null;
  /** Still running at its deadline, so it was killed. */
  killed: boolean;
  /** Wall clock when the process exited. */
  exitedAt: number;
  stderr: string;
  /** Absent when the run was killed or wrote no capture. */
  capture?: ParsedCapture;
}

/**
 * Start one `fsdev run` and go on, for a goal that runs its turns at once: its
 * capture once it exits, or a SIGKILL to its process group at `deadlineMs`. The
 * child gets none of this process's `FSDEV_*` variables. Rejects when it can't be
 * started or its capture can't be read.
 */
export async function startFsdev(
  options: Required<Pick<RunFsdevOptions, "app" | "flow" | "action" | "input" | "capture" | "config" | "env">> & { deadlineMs: number },
): Promise<FsdevTurn> {
  const { app, flow, action, capture, config, deadlineMs } = options;
  const inputFile = `${capture}.input.json`;
  writeFileSync(inputFile, JSON.stringify(options.input));
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("FSDEV_")));
  const child = spawn("pnpm", ["fsdev", "run", flow, action, "--input-file", inputFile, "--capture", capture, "--quiet", "--config", config], {
    cwd: app,
    env: { ...inherited, ...options.env },
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  let killed = false;
  let exitedAt = 0;
  const timer = setTimeout(() => {
    killed = true;
    stopProcessGroup(child, "SIGKILL");
  }, deadlineMs);
  const exit = await new Promise<number | null>((resolve, reject) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      exitedAt = Date.now();
    });
    onClosed(child, resolve);
  });
  const ended = { exit, killed, exitedAt, stderr };
  return killed || !existsSync(capture) ? ended : { ...ended, capture: readCapture(capture) };
}

/**
 * Read a capture file and reconstruct the final state of every item.
 *
 * Any event carrying `item.id` contributes a snapshot; the last one wins. Do
 * NOT filter to `item_added` — that is precisely the first-snapshot bug.
 */
export function readCapture(path: string): ParsedCapture {
  const raw = JSON.parse(readFileSync(path, "utf8")) as CaptureFile;
  const byId = new Map<string, CapturedItem>();
  for (const event of raw.events ?? []) {
    const id = event.item?.id;
    if (id !== undefined) byId.set(id, event.item as CapturedItem);
  }
  return { raw, result: raw.result ?? {}, items: [...byId.values()] };
}

/**
 * Pull the text out of a message item, whether its content is a bare string, an
 * array of content parts (`{ type, text }`), or a `text` field.
 */
export function messageText(item: CapturedItem | undefined): string {
  const content = item?.content ?? item?.text ?? "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : ((part as { text?: string })?.text ?? "")))
      .join(" ");
  }
  return String(content);
}
