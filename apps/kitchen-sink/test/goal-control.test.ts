/**
 * `goalControl()` — the one gate every goal control passes through.
 *
 * A control swaps real behaviour for a broken stand-in so a goal check can be
 * seen to fail. That must never reach a deployed build, so the gate reads
 * `GOAL_CONTROL` only under `KITCHEN_SINK_TEST_MODE=1`.
 *
 * And V4 of `specs/issues/FIX-1611/PLAN.md` (BR-22): every control this app
 * carries asks the gate rather than the environment, so each is inert outside
 * test mode; and nothing under `packages/` reads a control at all. Each
 * control is also seen to swap its stand-in in under test mode, so "inert" is
 * not a control that never does anything.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { goalControl, pageGoalControl } from "@/lib/goal-control";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("goalControl", () => {
  it("names no control outside test mode, whatever GOAL_CONTROL says", () => {
    vi.stubEnv("GOAL_CONTROL", "no-route");
    vi.stubEnv("KITCHEN_SINK_TEST_MODE", "");
    expect(goalControl()).toBeUndefined();
    vi.stubEnv("KITCHEN_SINK_TEST_MODE", "0");
    expect(goalControl()).toBeUndefined();
  });

  it("names the control in test mode, and none when GOAL_CONTROL is empty", () => {
    vi.stubEnv("KITCHEN_SINK_TEST_MODE", "1");
    vi.stubEnv("GOAL_CONTROL", "no-route");
    expect(goalControl()).toBe("no-route");
    vi.stubEnv("GOAL_CONTROL", "");
    expect(goalControl()).toBeUndefined();
  });
});

const APP = fileURLToPath(new URL("..", import.meta.url));
const REPO = join(APP, "..", "..");

/** Every TypeScript source file under `dir`, skipping dependencies and build output. */
function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".next" || entry.startsWith(".")) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourcesUnder(path));
    else if (/\.(ts|tsx|mts)$/.test(entry)) out.push(path);
  }
  return out;
}

describe("V4 · every control is read through the gate, and only in this app (BR-22)", () => {
  it("reads GOAL_CONTROL in one place in the app: the gate", () => {
    const readers = ["app", "components", "flows", "lib", "workforce", "fsdev.config.ts"]
      .flatMap((part) => (part.endsWith(".ts") ? [join(APP, part)] : sourcesUnder(join(APP, part))))
      .filter((path) => /process\.env\.GOAL_CONTROL|env\[["']GOAL_CONTROL["']\]/.test(readFileSync(path, "utf8")))
      .map((path) => relative(APP, path));
    expect(readers).toEqual(["lib/goal-control.ts"]);
  });

  it("reads no control anywhere under packages/", () => {
    const names = ["GOAL_CONTROL", "KITCHEN_SINK_TEST_MODE"];
    // A lab under a package's `test/fixtures/` is a goal lab a test loads, not
    // package code, and a goal lab reads its own control.
    const fixtures = `${sep}test${sep}fixtures${sep}`;
    const hits = sourcesUnder(join(REPO, "packages"))
      .filter((path) => !path.includes(fixtures))
      .flatMap((path) => {
        const text = readFileSync(path, "utf8");
        return names.filter((name) => text.includes(name)).map((name) => `${relative(REPO, path)}: ${name}`);
      });
    expect(hits).toEqual([]);
  });

  /** Each control, off and on: what it hands back outside test mode, and in it. */
  const catalog = {};
  /** The coordinator's file in the folder the app would serve, and whether `line` is in it. */
  const servedSays = async (line: string) => {
    const { workforceFolderUnderControl } = await import("@/lib/coordinator-control");
    const root = fileURLToPath(new URL("../workforce", import.meta.url));
    const served = workforceFolderUnderControl(root);
    const says = readFileSync(join(served, "teams/support/workers/help/WORKER.md"), "utf8").split("\n").includes(line);
    // The app's own tree is never changed: a control edits a copy.
    const own = readFileSync(join(root, "teams/support/workers/help/WORKER.md"), "utf8").split("\n").includes(line);
    return { swapped: says && served !== root && !own };
  };

  const controls: Array<[name: string, apply: () => Promise<{ swapped: boolean }>]> = [
    ["no-landing", async () => ({ swapped: (await import("@/lib/landing-control")).landingControl(catalog) !== undefined })],
    ["no-route", () => servedSays("routing: everyone")],
    ["answers-go-on", () => servedSays("rounds: 1")],
    [
      "no-delivery",
      async () => {
        const { workforceFolderUnderControl } = await import("@/lib/coordinator-control");
        const served = workforceFolderUnderControl(fileURLToPath(new URL("../workforce", import.meta.url)));
        // The copy's coordinator lists no delegate and no fallback.
        const front = readFileSync(join(served, "teams/support/workers/help/WORKER.md"), "utf8").split("\n---\n")[0]!;
        return { swapped: !/^(delegates|fallback):/m.test(front) };
      },
    ],
    [
      "gate-open",
      async () => {
        // The host is off, so only the control can let a built mode through.
        const { decideAvailability } = await import("@/lib/harness-gate");
        const modes = [{ id: "codex", label: "Codex", href: "/codex", flowKind: "codex-session" }] as const;
        const decided = await decideAvailability({ workspace: { ok: false, reason: "off" }, modes, checks: {} });
        return { swapped: decided.codex.available };
      },
    ],
  ];

  it.each(controls)("%s: inert outside test mode, and swapped in under it", async (name, apply) => {
    vi.stubEnv("GOAL_CONTROL", name);
    vi.stubEnv("KITCHEN_SINK_TEST_MODE", "");
    expect(await apply()).toEqual({ swapped: false });
    vi.stubEnv("KITCHEN_SINK_TEST_MODE", "1");
    expect(await apply()).toEqual({ swapped: true });
  });
});

describe("pageGoalControl", () => {
  const opened = (query: string) => new URLSearchParams(query);

  it("ignores ?goalControl in a build not made for tests", () => {
    vi.stubEnv("NEXT_PUBLIC_KITCHEN_SINK_TEST_MODE", "");
    expect(pageGoalControl(opened("goalControl=no-live"))).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_KITCHEN_SINK_TEST_MODE", "0");
    expect(pageGoalControl(opened("goalControl=no-live"))).toBeUndefined();
  });

  it("names the control a test build's page was opened with, and none when absent", () => {
    vi.stubEnv("NEXT_PUBLIC_KITCHEN_SINK_TEST_MODE", "1");
    expect(pageGoalControl(opened("goalControl=no-live"))).toBe("no-live");
    expect(pageGoalControl(opened("goalControl="))).toBeUndefined();
    expect(pageGoalControl(opened(""))).toBeUndefined();
  });
});
