/**
 * The goal DSL — a goal declared as what it is, then run.
 *
 *   await goal("kits › it installs in any order", { model: "n/a" })
 *     .control("list-order", { patches: [...], mustFail: ["a:entries", "a:order"] })
 *     .setup(async ({ scratch, defer }) => ({ app: await serve(scratch) }))
 *     .leg("a", "every kit is served", async ({ app, check, equal, over }) => { ... })
 *     .it("a refusal names the setting", ({ check }) => { ... })
 *     .run();
 *
 * It owns the scaffolding every runner repeats, and nothing a goal grades:
 *
 * - **Tags.** `check("served", ok, detail)` in leg `a` records `a:served — detail`,
 *   one format for every goal. `.it(...)` is a leg with no letter, so its tags
 *   are bare.
 * - **Controls.** `GOAL_CONTROL=<name>` is checked against the declared names. A
 *   control with `patches` re-runs this file under them (`runPatchedGoal`), so
 *   the patch reaches this process and every process it starts; one without
 *   patches is a switch the goal reads as `control`. Either way the run is then
 *   graded as a control, from the tags the run recorded in memory: it holds when
 *   every `mustFail` tag went red, nothing outside `mustFail` and `alsoRed` did,
 *   and nothing threw; exit 0. Otherwise the control is broken,
 *   exit 1.
 * - **Lifecycle.** `setup` builds what the legs share; `defer` registers a
 *   teardown that runs last-in first-out after the legs, whether they passed,
 *   failed or threw. `host` starts a server with `startHost` and defers its stop.
 * - **Legs.** `GOAL_LEGS=a,c` runs a subset; `--list` prints the goal's legs and
 *   controls without running anything. A leg that throws ends the run: later legs
 *   read what it left, so they would only echo it.
 *
 * Verdicts stay `runGoal`'s: PASS / FAIL / CAN'T TELL, and `over` is `tell.over`
 * with the leg's name in front.
 */
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { errorText } from "@flow-state-dev/core/helpers";
import { fileURLToPath } from "node:url";
import { goalTmpDir, REPO_ROOT } from "./paths.mts";
import { runPatchedGoal, type ModulePatch } from "./module-patch.mts";
import { runGoal, type TellOptions } from "./verdict.mts";
import { sleep } from "./time.mts";
import { startHost, type Host, type StartHostOptions } from "./server.mts";

/** What a goal is, beside its title. */
export interface GoalMeta {
  /** The model a goal runs on, or `n/a` for a model-free goal. */
  model: string;
  /** The tracking issue, when there is one. */
  issue?: string;
  /** Env vars a run needs. A missing one is a `blocked:` FAIL before any leg runs. */
  needs?: string[];
}

/** One named control: what it degrades, and the tags that must go red. */
interface ControlSpec {
  /** Load-time patches. Omit for a control the goal reads itself (`ctx.control`). */
  patches?: ModulePatch[];
  /** The tags it must fail, by name (`a:served`, or a bare tag from `.it`). */
  mustFail: string[];
  /** Co-failures the goal documents. Any other red tag breaks the control. Default none. */
  alsoRed?: string[];
  /** Only these legs run under it (the rest would only add noise). */
  legs?: string[];
}

/** What every leg body is handed, beside what `setup` returned. */
export interface LegContext {
  /** The active control's name, `""` when none. */
  control: string;
  /** A scratch directory unique to this run. */
  scratch: string;
  /** Record a failure under this leg's tag. */
  fail(tag: string, detail: string): void;
  /** Pass when `ok`; otherwise record `detail` under the tag. Returns `ok`. */
  check(tag: string, ok: boolean, detail: string): boolean;
  /** Pass when `actual` deep-equals `expected` (by JSON); the failure says both. Returns whether it did. */
  equal(tag: string, actual: unknown, expected: unknown, what: string): boolean;
  /** Pass when `text` contains `needle`. Returns whether it did. */
  includes(tag: string, text: string | undefined, needle: string, what: string): boolean;
  /** Floor a graded list: empty is CAN'T TELL. `tell.over`, named under this leg. */
  over<T>(name: string, values: readonly T[], options?: TellOptions): T[];
  /** A line of PASS evidence. */
  evidence(line: string): void;
  /** Progress on stderr, timestamped. */
  say(line: string): void;
  /** Register a teardown; teardowns run last-in first-out once the legs end. */
  defer(teardown: () => unknown): void;
  /** Start a host with `startHost` and defer its stop. */
  host(options: StartHostOptions): Promise<Host>;
  /** Read `probe` until `done` holds or `ms` runs out; the last value read. */
  until<T>(probe: () => T | Promise<T>, done: (value: T) => boolean, options?: { ms?: number; every?: number }): Promise<T>;
}

type Body<S> = (ctx: LegContext & S) => unknown;

interface Leg<S> {
  id: string;
  sentence: string;
  body: Body<S>;
}

/** The goal being declared. Every method returns the builder; `run` ends it. */
class Goal<S extends object = object> {
  readonly #title: string;
  readonly #meta: GoalMeta;
  readonly #controls = new Map<string, ControlSpec>();
  readonly #legs: Leg<S>[] = [];
  #setup: ((ctx: LegContext) => S | Promise<S>) | undefined;

  constructor(title: string, meta: GoalMeta) {
    this.#title = title;
    this.#meta = meta;
  }

  /** Declare a control the run understands as `GOAL_CONTROL=<name>`. */
  control(name: string, spec: ControlSpec): this {
    this.#controls.set(name, spec);
    return this;
  }

  /** Build what every leg shares. Register its teardown with `defer`. */
  setup<T extends object>(build: (ctx: LegContext) => T | Promise<T>): Goal<T> {
    const next = this as unknown as Goal<T>;
    next.#setup = build;
    return next;
  }

  /** A lettered leg: its tags read `<id>:<tag>`. */
  leg(id: string, sentence: string, body: Body<S>): this {
    this.#legs.push({ id, sentence, body });
    return this;
  }

  /** A leg with no letter: its tags are bare. */
  it(sentence: string, body: Body<S>): this {
    return this.leg("", sentence, body);
  }

  /** Run the goal and exit with its verdict. */
  async run(): Promise<never> {
    if (process.argv.includes("--list")) this.#list();

    const controlName = process.env.GOAL_CONTROL ?? "";
    const control = controlName === "" ? undefined : this.#controls.get(controlName);
    if (controlName !== "" && control === undefined) {
      console.error(`unknown GOAL_CONTROL "${controlName}"; known: ${[...this.#controls.keys()].join(", ") || "none"}`);
      process.exit(2);
    }
    const slug = slugOf(this.#title);
    const scratch = goalTmpDir(slug);
    if (control?.patches !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
      process.exit(runPatchedGoal({ patches: control.patches, scratch, label: `control ${controlName}:` }).status);
    }

    const wanted = process.env.GOAL_LEGS?.split(",").map((s) => s.trim()) ?? control?.legs;
    const legs = this.#legs.filter((leg) => wanted === undefined || wanted.includes(leg.id));
    for (const id of wanted ?? []) {
      if (!this.#legs.some((leg) => leg.id === id)) throw new Error(`unknown leg "${id}"; known: ${this.#legs.map((l) => l.id).join(", ")}`);
    }

    const say = (line: string) => console.error(`[${slug} ${new Date().toISOString().slice(11, 19)}] ${line}`);
    const missing = (this.#meta.needs ?? []).filter((key) => (process.env[key] ?? "") === "");
    if (missing.length > 0) {
      console.error(`FAIL —\n  - blocked: ${missing.join(", ")} not set, so this goal can't run here`);
      process.exit(1);
    }

    const verdict = control === undefined ? undefined : new ControlVerdict(controlName, control);
    if (verdict !== undefined) verdict.hookExit();

    return runGoal(async (failures, tell) => {
      const evidence: string[] = [];
      const teardowns: Array<() => unknown> = [];
      const base = (id: string): LegContext => {
        const tag = (t: string) => (id === "" ? t : `${id}:${t}`);
        const ctx: LegContext = {
          control: controlName,
          scratch,
          fail: (t, detail) => {
            failures.push(`${tag(t)} — ${detail}`);
            verdict?.red.add(tag(t));
          },
          check: (t, ok, detail) => (ok || ctx.fail(t, detail), ok),
          equal: (t, actual, expected, what) =>
            ctx.check(t, JSON.stringify(actual) === JSON.stringify(expected), `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`),
          includes: (t, text, needle, what) => ctx.check(t, (text ?? "").includes(needle), `${what} is missing ${JSON.stringify(needle)}: ${JSON.stringify((text ?? "").slice(0, 300))}`),
          over: (name, values, options) => tell.over(id === "" ? name : `${id} · ${name}`, values, options),
          evidence: (line) => void evidence.push(id === "" ? line : `${id}: ${line}`),
          say,
          defer: (teardown) => void teardowns.push(teardown),
          host: async (options) => {
            const started = await startHost(options);
            ctx.defer(() => started.stop());
            return started;
          },
          until: async (probe, done, options) => {
            const deadline = Date.now() + (options?.ms ?? 10_000);
            let value = await probe();
            while (!done(value) && Date.now() < deadline) {
              await sleep(options?.every ?? 250);
              value = await probe();
            }
            return value;
          },
        };
        return ctx;
      };
      try {
        const shared = (this.#setup === undefined ? {} : await this.#setup(base("setup"))) as S;
        for (const leg of legs) {
          if (leg.sentence !== "") say(`${leg.id === "" ? "" : `leg ${leg.id}: `}${leg.sentence}`);
          await leg.body({ ...base(leg.id), ...shared });
        }
      } catch (error) {
        if (verdict !== undefined) verdict.threw = errorText(error);
        throw error;
      } finally {
        for (const teardown of teardowns.reverse()) {
          try {
            await teardown();
          } catch (error) {
            say(`teardown threw: ${errorText(error)}`);
          }
        }
      }
      return { failures, evidence: evidence.join(" · ") };
    });
  }

  #list(): never {
    console.log(`${this.#title}\n  model: ${this.#meta.model}${this.#meta.issue ? `\n  issue: ${this.#meta.issue}` : ""}`);
    for (const leg of this.#legs) console.log(`  leg ${leg.id || "·"}: ${leg.sentence}`);
    for (const [name, spec] of this.#controls) console.log(`  control ${name}: must fail ${spec.mustFail.join(", ")}`);
    process.exit(0);
  }
}

/**
 * Grades a run under a control, from what the run recorded in memory: the tags
 * `fail` turned red, and whether setup or a leg threw. `runGoal` prints the
 * verdict and exits; the exit is mapped to the control's own verdict, and
 * nothing printed is read back.
 */
class ControlVerdict {
  readonly #name: string;
  readonly #spec: ControlSpec;
  /** Every tag `fail` recorded. */
  readonly red = new Set<string>();
  /** The message of a throw from setup or a leg, if one ended the run. */
  threw: string | undefined;

  constructor(name: string, spec: ControlSpec) {
    this.#name = name;
    this.#spec = spec;
  }

  hookExit(): void {
    const exit = process.exit.bind(process);
    process.exit = ((code?: number) => exit(this.#grade(code ?? 0))) as typeof process.exit;
  }

  #grade(code: number): number {
    if (code === 2 || code === 3 || code === 4) return code; // a usage error, a blind read, or a missing patch target: the control graded nothing
    const red = [...this.red];
    const missed = this.#spec.mustFail.filter((tag) => !this.red.has(tag));
    const allowed = new Set([...this.#spec.mustFail, ...(this.#spec.alsoRed ?? [])]);
    // A throw is the control breaking the run, not the assertion it names, whatever its message says.
    const extra = [...red.filter((tag) => !allowed.has(tag)), ...(this.threw === undefined ? [] : [`threw: ${this.threw.slice(0, 120)}`])];
    if (missed.length === 0 && extra.length === 0) {
      const also = red.filter((t) => !this.#spec.mustFail.includes(t));
      console.log(`CONTROL HELD — ${this.#name} failed ${this.#spec.mustFail.join(", ")}, as it must${also.length > 0 ? ` (also red: ${also.join(", ")})` : ""}`);
      return 0;
    }
    const why = [missed.length > 0 ? `left green: ${missed.join(", ")}` : "", extra.length > 0 ? `red outside its set: ${extra.join(", ")}` : ""].filter(Boolean);
    console.log(`CONTROL BROKEN — ${this.#name} ${why.join("; ")}`);
    return 1;
  }
}

/** The goal folder's `it` name from a title like `kits › it installs in any order`. */
function slugOf(title: string): string {
  const it = title.split("›").pop()!.trim().replace(/^it\s+/, "");
  return it.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/** Start declaring a goal. Finish with `.run()`. */
export function goal(title: string, meta: GoalMeta): Goal {
  return new Goal(title, meta);
}

/** The directory of the goal file `url` names: `here(import.meta.url)`. */
export function here(url: string, ...segments: string[]): string {
  return join(fileURLToPath(new URL(".", url)), ...segments);
}

/**
 * Whether the runner at `runPath` (relative to the repository, or absolute) is
 * on this DSL: one not listed in `goals/scripts/legacy-runners.txt`. A parent
 * that runs a child under `GOAL_CONTROL` reads a DSL child's own grade
 * ({@link controlHeld}) and grades a legacy child's `FAIL —` list itself.
 */
export function onGoalDsl(runPath: string): boolean {
  const goals = join(REPO_ROOT, "goals");
  const listed = readFileSync(join(goals, "scripts", "legacy-runners.txt"), "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim());
  return !listed.includes(relative(goals, resolve(REPO_ROOT, runPath)));
}

/** Whether a DSL child's run under a control held: it exits 0 and prints `CONTROL HELD`. */
export function controlHeld(code: number | null, output: string): boolean {
  return code === 0 && /^CONTROL HELD — /m.test(output);
}
