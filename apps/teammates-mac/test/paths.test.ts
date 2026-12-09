/**
 * Where the app keeps things: the app folder is `~/Library/Application Support/Teammates` and the
 * window's data beside it, never in it (`init` needs the folder empty); packaged, it runs the bundled
 * Node and Teammates; from a checkout, the checkout's own `teammates`.
 */
import { describe, expect, it } from "vitest";
import { joinPaths, pathFromShellOutput } from "../src/login-path.ts";
import { appPaths, APP_FOLDER_VARIABLE, type PathInputs } from "../src/paths.ts";

const inputs = (over: Partial<PathInputs> = {}): PathInputs => ({
  packaged: true,
  resourcesPath: "/Applications/Teammates.app/Contents/Resources",
  appData: "/Users/sam/Library/Application Support",
  logs: "/Users/sam/Library/Logs/Teammates",
  appRoot: "/repo/apps/teammates-mac",
  env: {},
  devNode: "/usr/local/bin/node",
  ...over,
});

describe("the app's paths", () => {
  it("keeps the app folder in Application Support and the window's data outside it", () => {
    const paths = appPaths(inputs());
    expect(paths.appDir).toBe("/Users/sam/Library/Application Support/Teammates");
    expect(paths.windowDataDir.startsWith(`${paths.appDir}/`)).toBe(false);
    expect(paths.windowDataDir).not.toBe(paths.appDir);
  });

  it("runs the Teammates bundled in the app on the Node bundled with it", () => {
    const paths = appPaths(inputs());
    expect(paths.node).toBe("/Applications/Teammates.app/Contents/Resources/node/bin/node");
    expect(paths.teammates).toBe("/Applications/Teammates.app/Contents/Resources/teammates/node_modules/@flow-state-dev/teammates/bin/teammates.mjs");
    expect(paths.nodeBinDir).toBe("/Applications/Teammates.app/Contents/Resources/node/bin");
  });

  it("runs the checkout's teammates on pnpm's Node from a checkout", () => {
    const paths = appPaths(inputs({ packaged: false }));
    expect(paths.node).toBe("/usr/local/bin/node");
    expect(paths.teammates).toBe("/repo/packages/teammates/bin/teammates.mjs");
    expect(paths.nodeBinDir).toBeUndefined();
  });

  it(`takes another app folder from ${APP_FOLDER_VARIABLE}, and ignores it empty`, () => {
    expect(appPaths(inputs({ env: { [APP_FOLDER_VARIABLE]: "/tmp/second-team" } })).appDir).toBe("/tmp/second-team");
    expect(appPaths(inputs({ env: { [APP_FOLDER_VARIABLE]: " " } })).appDir).toBe("/Users/sam/Library/Application Support/Teammates");
  });
});

describe("the login shell's PATH", () => {
  it("is read between its marks, whatever a profile prints around it", () => {
    expect(pathFromShellOutput("Welcome!\n__TEAMMATES_PATH__/opt/homebrew/bin:/usr/bin__TEAMMATES_PATH__\nbye")).toBe("/opt/homebrew/bin:/usr/bin");
    expect(pathFromShellOutput("no marks here")).toBeUndefined();
    expect(pathFromShellOutput("__TEAMMATES_PATH____TEAMMATES_PATH__")).toBeUndefined();
  });

  it("puts the bundled Node first and lists nothing twice", () => {
    expect(joinPaths("/app/node/bin", "/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin", ["/bin", "/sbin"])).toBe("/app/node/bin:/opt/homebrew/bin:/usr/bin:/bin:/sbin");
    expect(joinPaths(undefined, "::/usr/bin")).toBe("/usr/bin");
  });
});
