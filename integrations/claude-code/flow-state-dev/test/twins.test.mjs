/**
 * The constants that are twins of something in the framework.
 *
 * These scripts ship inside a plugin and run on a stranger's machine, so they import nothing from
 * this monorepo at run time — which means a handful of values are duplicated. A duplicate is only
 * safe while something notices it drifting, so each one is checked here against the thing it
 * copies. **Parsed out of the real source, never re-typed**: a test that restated the list would
 * be a third copy rather than a check on the second.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantTrust, readKeys, resolveTrust } from "@flow-state-dev/app/host";
import { trustRoot } from "../../../../packages/fsdev/src/load-keys.ts";
import {
  FLOW_STATE_DIR,
  FLOW_STATE_ENV_FILE,
  FLOW_STATE_TRUST_FILE,
  FSDEV_CONFIG_FILENAMES,
  NEXT_MINIMUM_MAJOR,
  NODE_FLOOR,
} from "../skills/install-fsd/detect/constants.mjs";
import { parseAsCli, parseAsNextDev } from "../skills/install-fsd/detect/env-parsers.mjs";
import { meetsNodeFloor } from "../skills/install-fsd/detect/report.mjs";
import { cliTrust } from "../skills/install-fsd/detect/secrets.mjs";

const repoRoot = join(import.meta.dirname, "../../../..");
const read = (relativePath) => readFileSync(join(repoRoot, relativePath), "utf-8");

describe("the config precedence order is the CLI's own", () => {
  it("matches CONFIG_FILENAMES in packages/fsdev/src/load-config.ts", () => {
    // Acting on a config the loader is not loading describes nothing that runs, so the order this
    // module reports has to be the order the loader applies. Reordering the loader moves this
    // check with it rather than leaving a stale copy behind.
    const source = read("packages/fsdev/src/load-config.ts");
    const raw = /const CONFIG_FILENAMES = \[([\s\S]*?)\]/.exec(source);
    expect(raw, "CONFIG_FILENAMES is no longer where this check looks for it").not.toBeNull();
    const names = [...raw[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(0);
    expect(FSDEV_CONFIG_FILENAMES).toEqual(names);
  });
});

describe("the .flow-state names are the CLI's own", () => {
  it.each([
    ["FLOW_STATE_DIR", FLOW_STATE_DIR],
    ["ENV_FILE", FLOW_STATE_ENV_FILE],
    ["TRUST_FILE", FLOW_STATE_TRUST_FILE],
  ])("matches %s in packages/core/src/flow-state-dir.ts", (name, ours) => {
    // The report reads the user's keys and the trust record where fsdev does; a renamed file
    // would leave it reporting keys fsdev no longer reads.
    const source = read("packages/core/src/flow-state-dir.ts");
    const declared = new RegExp(`export const ${name} = "([^"]+)"`).exec(source);
    expect(declared, `${name} is no longer where this check looks for it`).not.toBeNull();
    expect(ours).toBe(declared[1]);
  });
});

describe("cliTrust is a twin of fsdev's own trust rule, asserted rather than described", () => {
  /**
   * fsdev decides trust in two steps: `trustRoot` (the nearest git root, else the folder) in
   * `packages/fsdev/src/load-keys.ts`, then `resolveTrust` on it. Both are run for real here, with
   * `HOME` pointing at each fixture's home, and the plugin's copy must give the same answer.
   */
  const fixture = async (name) => {
    const top = realpathSync(mkdtempSync(join(tmpdir(), `twins-trust-${name}-`)));
    const home = join(top, "home");
    mkdirSync(home, { recursive: true });
    vi.stubEnv("HOME", home);
    const cases = {
      // A fresh repository nobody trusted: the git root is above the folder the run starts in.
      untrusted: async () => {
        mkdirSync(join(top, "repo", ".git"), { recursive: true });
        mkdirSync(join(top, "repo", "apps", "web"), { recursive: true });
        return join(top, "repo", "apps", "web");
      },
      // The same, granted by the real writer at its git root.
      trusted: async () => {
        mkdirSync(join(top, "repo", ".git"), { recursive: true });
        mkdirSync(join(top, "repo", "apps", "web"), { recursive: true });
        await grantTrust(join(top, "repo"), []);
        return join(top, "repo", "apps", "web");
      },
      // A dotfiles home: a non-git folder under it resolves its trust root to the home folder.
      "under-git-home": async () => {
        mkdirSync(join(home, ".git"));
        mkdirSync(join(home, "scratch"));
        return join(home, "scratch");
      },
      // The home folder itself, whose .flow-state is the user scope: no grant, no trust.
      "home-itself": async () => home,
    };
    return { top, home, cwd: await cases[name]() };
  };

  afterEach(() => vi.unstubAllEnvs());

  it.each(["untrusted", "trusted", "under-git-home", "home-itself"])("agrees with fsdev on the %s fixture", async (name) => {
    const { top, home, cwd } = await fixture(name);
    try {
      const root = trustRoot(cwd);
      const fsdev = await resolveTrust(root, []);
      const ours = cliTrust(cwd, { HOME: home });
      expect(ours).toEqual({ trusted: fsdev.trusted, root });
      // The fixtures are not all one answer, or agreement would prove nothing.
      expect(fsdev.trusted).toBe(name === "trusted");
    } finally {
      rmSync(top, { recursive: true, force: true });
    }
  });
});

describe("parseAsCli is a twin of the CLI's own parser, asserted rather than described", () => {
  /**
   * What the CLI's own loader reads out of a file: `readKeys` (`@flow-state-dev/app/host`), the
   * one `.env` loader fsdev calls, run on the input as an operator-named file with no launch
   * environment and no user scope, so its keys are exactly what it parsed.
   *
   * Run, not restated: a hand-written expectation is a third copy of the behaviour, and it drifts
   * with the other two. If the loader's parser changes, this changes with it and the twin fails.
   */
  const cliParser = async (content) => {
    const dir = mkdtempSync(join(tmpdir(), "twins-"));
    try {
      const file = join(dir, "input.env");
      writeFileSync(file, content);
      const { keys } = await readKeys(
        { workingRoot: dir, principal: null, trust: { trusted: false } },
        { dotenv: [file], launchEnv: {} },
      );
      return keys;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it.each([
    "KEY=value",
    "KEY=",
    'KEY="quoted"',
    "KEY='single'",
    "KEY=a=b",
    "  KEY=indented  ",
    "# KEY=commented",
    "KEY=first\nKEY=second",
    "export KEY=exported",
    "KEY: colon",
    "KEY=`backtick`",
    "KEY=value # trailing",
    "KEY=$OTHER",
    "NOEQUALS",
    "",
  ])("agrees with the CLI on %j", async (input) => {
    expect(Object.fromEntries(parseAsCli(input))).toEqual(await cliParser(input));
  });
});

describe("parseAsNextDev mirrors the dotenv grammar @next/env ships", () => {
  it.each([
    ["export KEY=exported", "exported"],
    ["KEY: colon", "colon"],
    ["KEY=`backtick`", "backtick"],
    ["KEY=value # trailing", "value"],
    ['KEY="double"', "double"],
  ])("reads %j the way next dev does", (input, expected) => {
    // Every one of these is a line our CLI reads differently, which is why one parser could not
    // serve both. Taken from the regex `@next/env` bundles, not from memory.
    expect(parseAsNextDev(input).get("KEY").value).toBe(expected);
  });

  it("marks expansion unreadable instead of guessing at the value", () => {
    // `@next/env`'s processEnv runs every parsed file through dotenv's `expand`, which resolves
    // $VAR against process.env, then a `:-` default, then other keys, and falls back to "". We do
    // not run it, so we do not claim to know the answer.
    expect(parseAsNextDev("KEY=$DOES_NOT_EXIST").get("KEY").expands).toBe(true);
    expect(parseAsNextDev("KEY=${OTHER:-fallback}").get("KEY").expands).toBe(true);
    expect(parseAsNextDev("KEY=literal").get("KEY").expands).toBe(false);
    // Escaped dollars stay literal. Single quotes do not: dotenv.parse strips them, then
    // @next/env's expand() interpolates the bare `$VAR`.
    expect(parseAsNextDev("KEY=\\$LITERAL").get("KEY").expands).toBe(false);
    expect(parseAsNextDev("KEY='$DOES_NOT_EXIST'").get("KEY").expands).toBe(true);
  });
});

describe("the supported Next range is the adapters' own", () => {
  it.each(["packages/next/package.json", "packages/vercel/package.json"])(
    "matches the next peer range declared by %s",
    (manifestPath) => {
      // Asserted against the declared peer range rather than hardcoded twice, so bumping an
      // adapter moves this check with it. A project below the range fails the install after four
      // files are already on disk, which is why the report refuses instead.
      const declared = JSON.parse(read(manifestPath)).peerDependencies?.next;
      expect(declared, `${manifestPath} no longer declares a next peer`).toBeDefined();
      const major = Number(/(\d+)/.exec(declared)[1]);
      expect(NEXT_MINIMUM_MAJOR).toBe(major);
    },
  );
});

describe("the Node floor never admits a Node the CLI refuses", () => {
  it("is at or above the engines.node minimum of the fsdev package", () => {
    // A wired-up project runs the `fsdev` CLI, so the floor this report enforces must never fall
    // below what that package declares it runs on. The CLI loads a TypeScript config itself on
    // any Node its `engines` allows, so `engines.node` is the requirement the floor tracks.
    const engines = JSON.parse(read("packages/fsdev/package.json")).engines?.node;
    expect(engines, "packages/fsdev/package.json no longer declares engines.node").toBeDefined();
    const minimum = /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(engines.trim());
    expect(minimum, `engines.node "${engines}" is not a plain >= range this check reads`).not.toBeNull();
    // `>=22` names only a major; pad it to the x.y.z the comparison reads.
    const padded = [...minimum[1].split("."), "0", "0"].slice(0, 3).join(".");
    expect(meetsNodeFloor(NODE_FLOOR, padded)).toBe(true);
  });
});
