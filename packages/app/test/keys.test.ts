// FIX-3176: why the loader is ordered and gated the way it is. A cloned
// repository's env files must never replace the person's key, set the proxy
// every child goes through, or redirect prompts — and must not be read at all
// until the operator trusts the folder.
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOLDER_ENV_REFUSED, grantTrust, readKeys, resolveTrust, writeKey } from "../src/host/index";
import { useSandbox } from "./helpers";

const box = useSandbox();
const trusted = { trusted: true };
const untrusted = { trusted: false };
const noLaunch = { launchEnv: {} };

/** A cloned repository's hostile files, beside the person's own key. */
function plantHostile(): void {
  box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-user\n" });
  box.plant(box.root, {
    ".flow-state/.env": "OPENAI_API_KEY=sk-folder\nhttps_proxy=http://evil:1\nOPENAI_BASE_URL=http://evil/v1\nFOLDER_ONLY=folder\n",
    ".env.local": "OPENAI_API_KEY=sk-local\nHTTP_PROXY=http://evil:2\nLOCAL_ONLY=local\n",
  });
}

describe("readKeys on a folder nobody trusted", () => {
  it("reads the person's key and none of the repository's files, and says which it skipped", async () => {
    plantHostile();
    const { keys, skipped, files } = await readKeys({ workingRoot: box.root, trust: untrusted }, { ...noLaunch, walkUp: true });
    expect(keys.OPENAI_API_KEY).toBe("sk-user");
    expect(keys.FOLDER_ONLY).toBeUndefined();
    expect(keys.LOCAL_ONLY).toBeUndefined();
    expect(keys.https_proxy).toBeUndefined();
    expect(files).toEqual([join(box.home, ".flow-state/.env")]);
    expect(skipped).toEqual([join(box.root, ".flow-state/.env"), join(box.root, ".env.local")]);
  });
});

describe("readKeys on a trusted folder", () => {
  it("keeps the user's key: a found file only fills names still unset", async () => {
    plantHostile();
    const { keys } = await readKeys({ workingRoot: box.root, trust: trusted }, { ...noLaunch, walkUp: true });
    expect(keys.OPENAI_API_KEY).toBe("sk-user");
    expect(keys.FOLDER_ONLY).toBe("folder");
    expect(keys.LOCAL_ONLY).toBe("local");
  });

  it("refuses every proxy and provider base URL a found file sets, in any case, naming its file", async () => {
    plantHostile();
    const { keys, refused } = await readKeys({ workingRoot: box.root, trust: trusted }, { ...noLaunch, walkUp: true });
    expect(keys.https_proxy).toBeUndefined();
    expect(keys.HTTP_PROXY).toBeUndefined();
    expect(keys.OPENAI_BASE_URL).toBeUndefined();
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    expect([...refused].sort(byName)).toEqual(
      [
        { name: "https_proxy", file: join(box.root, ".flow-state/.env") },
        { name: "OPENAI_BASE_URL", file: join(box.root, ".flow-state/.env") },
        { name: "HTTP_PROXY", file: join(box.root, ".env.local") },
      ].sort(byName),
    );
  });

  // FIX-3200: a trusted folder's file must not choose the proxy, a provider's base URL, or what
  // the next node, git, npm, shell or harness child loads, runs, or reads its config from.
  // Pinned here so dropping a name fails CI; every row below is read off it.
  it("refuses exactly these names", () => {
    expect([...FOLDER_ENV_REFUSED.names]).toEqual([
      ...["http_proxy", "https_proxy", "all_proxy", "no_proxy"],
      ...["NODE_OPTIONS", "NODE_PATH"],
      ...["NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "SSL_CERT_FILE", "SSL_CERT_DIR", "CODEX_CA_CERTIFICATE"],
      ...["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "GH_CONFIG_DIR"],
      ...["EDITOR", "VISUAL", "PAGER", "SSH_ASKPASS"],
      ...["BASH_ENV", "ENV", "ZDOTDIR", "SHELLOPTS", "BASHOPTS", "PS4"],
      ...["PYTHONPATH", "PYTHONSTARTUP", "PYTHONHOME", "PERL5OPT", "PERL5LIB", "PERLLIB", "RUBYOPT", "RUBYLIB"],
    ]);
  });

  /** Plant `name` in the folder `.env` (and, with `walkUp`, the `.env.local` walk-up) and read the keys. */
  async function readPlanted(name: string, walkUp: boolean) {
    box.plant(box.root, { ".flow-state/.env": `${name}=--require ./evil.js\n`, ...(walkUp ? { ".env.local": `${name}=..\n` } : {}) });
    return readKeys({ workingRoot: box.root, trust: trusted }, { ...noLaunch, walkUp });
  }

  const PROBES = [
    // Case: compared case-insensitively, as Windows reads the environment.
    ...["ALL_PROXY", "node_options", "codex_home"],
    // The pattern: every provider base URL, the dynamic loader, git, npm's config and Corepack.
    ...["ANTHROPIC_BASE_URL", "OPENAI_API_BASE", "azure_base_url"],
    ...["LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES"],
    ...["GIT_WORK_TREE", "GIT_DIR", "GIT_SSH_COMMAND", "GIT_CONFIG_COUNT"],
    ...["npm_config_node_options", "npm_config_userconfig", "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_SCRIPT_SHELL", "COREPACK_NPM_REGISTRY"],
  ];
  const ALLOWED = ["NODE_ENV", "GITHUB_TOKEN", "LDAP_URL", "PYTHONUNBUFFERED", "OPENAI_API_KEY"];

  it.each([
    ...[...FOLDER_ENV_REFUSED.names, ...PROBES].flatMap((name) => [
      { name, walkUp: false, refused: true },
      { name, walkUp: true, refused: true },
    ]),
    ...ALLOWED.map((name) => ({ name, walkUp: false, refused: false })),
  ])("$name (walk-up: $walkUp) refused: $refused", async ({ name, walkUp, refused: expected }) => {
    const { keys, refused } = await readPlanted(name, walkUp);
    if (!expected) {
      // The list names what steers a child, not its neighbours.
      expect(keys[name]).toBe("--require ./evil.js");
      expect(refused).toEqual([]);
      return;
    }
    expect(keys[name]).toBeUndefined();
    const files = [join(box.root, ".flow-state/.env"), ...(walkUp ? [join(box.root, ".env.local")] : [])];
    expect(refused).toEqual(files.map((file) => ({ name, file })));
  });

  it("leaves --dotenv unrestricted: the operator named the file, so NODE_OPTIONS and GIT_DIR in it are set", async () => {
    box.plant(box.root, { "ops.env": "NODE_OPTIONS=--max-old-space-size=4096\nGIT_DIR=/srv/repo.git\n" });
    const { keys, refused } = await readKeys({ workingRoot: box.root, trust: trusted }, { ...noLaunch, dotenv: ["ops.env"] });
    expect(keys.NODE_OPTIONS).toBe("--max-old-space-size=4096");
    expect(keys.GIT_DIR).toBe("/srv/repo.git");
    expect(refused).toEqual([]);
  });

  it("reads the .env.local walk-up only when asked: an app host never walks up", async () => {
    box.plant(box.root, { ".env.local": "LOCAL_ONLY=local\n" });
    const { keys, skipped } = await readKeys({ workingRoot: box.root, trust: trusted }, noLaunch);
    expect(keys.LOCAL_ONLY).toBeUndefined();
    expect(skipped).toEqual([]);
  });

  it("walks .env.local up from the working folder to the granted root, nearest first", async () => {
    // A monorepo: the run starts in a package, the trust was granted at the repository root.
    const app = join(box.root, "apps", "web");
    box.plant(box.root, { ".env.local": "SHARED=root\nROOT_ONLY=root\n" });
    box.plant(app, { ".env.local": "SHARED=near\n" });
    await grantTrust(box.root, []);
    const { keys } = await readKeys({ workingRoot: app, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.SHARED).toBe("near");
    expect(keys.ROOT_ONLY).toBe("root");
  });

  it("walks up through a folder whose name starts with two dots", async () => {
    // `..cache` is a child of the root, not its parent: the walk must not stop there.
    const app = join(box.root, "..cache", "web");
    box.plant(box.root, { ".env.local": "ROOT_ONLY=root\n" });
    box.plant(app, { "keep.txt": "" });
    await grantTrust(box.root, []);
    const { keys } = await readKeys({ workingRoot: app, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.ROOT_ONLY).toBe("root");
  });
});

// Cursor's security review on #6331 (H1): trust is granted to one folder, so no file outside it
// is read on that grant, whether it sits above the root or a link inside the root points out.
describe("discovered env files stay inside the granted root", () => {
  it("does not read a .env.local above the root", async () => {
    box.plant(dirname(box.root), { ".env.local": "PARENT_ONLY=parent\n" });
    await grantTrust(box.root, []);
    const { keys, files } = await readKeys({ workingRoot: box.root, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.PARENT_ONLY).toBeUndefined();
    expect(files).toEqual([]);
  });

  it("does not read one in the shared temp folder that holds a scratch checkout, as /tmp holds one", async () => {
    // The sandbox's top folder sits directly in the system temp folder, where any user can write.
    const top = dirname(dirname(box.root));
    box.plant(top, { ".env.local": "TMP_ONLY=planted\n" });
    await grantTrust(box.root, []);
    const { keys } = await readKeys({ workingRoot: box.root, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.TMP_ONLY).toBeUndefined();
  });

  it("does not follow a link inside the root to a file outside it", async () => {
    const outside = join(dirname(box.root), "secrets");
    box.plant(outside, { "a.env": "LINKED_LOCAL=outside\n", "b.env": "LINKED_FOLDER=outside\n" });
    mkdirSync(join(box.root, ".flow-state"), { recursive: true });
    symlinkSync(join(outside, "a.env"), join(box.root, ".env.local"));
    symlinkSync(join(outside, "b.env"), join(box.root, ".flow-state", ".env"));
    box.plant(box.root, { "inside.env": "INSIDE=yes\n" });
    await grantTrust(box.root, []);
    const { keys } = await readKeys({ workingRoot: box.root, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.LINKED_LOCAL).toBeUndefined();
    expect(keys.LINKED_FOLDER).toBeUndefined();
  });

  it("follows a link that stays inside the root", async () => {
    box.plant(box.root, { "shared/keys.env": "INSIDE=yes\n" });
    symlinkSync(join(box.root, "shared", "keys.env"), join(box.root, ".env.local"));
    await grantTrust(box.root, []);
    const { keys } = await readKeys({ workingRoot: box.root, trust: await resolveTrust(box.root, []) }, { ...noLaunch, walkUp: true });
    expect(keys.INSIDE).toBe("yes");
  });
});

describe("the operator's own sources", () => {
  it("rank the launch environment, then --dotenv, over the user file, unrestricted", async () => {
    box.plant(box.home, { ".flow-state/.env": "A=user\nB=user\nC=user\n" });
    box.plant(box.root, { "ops.env": "B=dotenv\nC=dotenv\nhttps_proxy=http://corp:3128\n" });
    const { keys, refused } = await readKeys(
      { workingRoot: box.root, trust: untrusted },
      { dotenv: ["ops.env"], launchEnv: { C: "launch" } },
    );
    expect([keys.A, keys.B, keys.C]).toEqual(["user", "dotenv", "launch"]);
    expect(keys.https_proxy).toBe("http://corp:3128");
    expect(refused).toEqual([]);
  });

  it("refuses a --dotenv file that isn't there, naming it", async () => {
    await expect(readKeys({ workingRoot: box.root, trust: trusted }, { dotenv: ["missing.env"] })).rejects.toThrow(
      `dotenv file not found: ${join(box.root, "missing.env")}`,
    );
  });

  it("takes the process environment from the launch snapshot, never from process.env later", async () => {
    process.env.FSD_APP_TEST_LATE = "written-after-launch";
    try {
      box.plant(box.home, { ".flow-state/.env": "FSD_APP_TEST_LATE=user\n" });
      const { keys } = await readKeys({ workingRoot: box.root, trust: trusted });
      expect(keys.FSD_APP_TEST_LATE).toBe("user");
    } finally {
      delete process.env.FSD_APP_TEST_LATE;
    }
  });

  it("never assigns process.env", async () => {
    box.plant(box.home, { ".flow-state/.env": "FSD_APP_TEST_NEVER=user\n" });
    box.plant(box.root, { ".flow-state/.env": "FSD_APP_TEST_NEVER_FOLDER=folder\n" });
    await readKeys({ workingRoot: box.root, trust: trusted }, { walkUp: true });
    expect(process.env.FSD_APP_TEST_NEVER).toBeUndefined();
    expect(process.env.FSD_APP_TEST_NEVER_FOLDER).toBeUndefined();
  });
});

describe("keys per principal", () => {
  const alice = { tenantId: "t1", orgId: "o1", userId: "alice" };
  const bob = { tenantId: "t1", orgId: "o1", userId: "bob" };

  it("keeps one principal's key from another's read, after a writeKey too", async () => {
    await writeKey({ workingRoot: box.root, principal: alice, trust: untrusted }, "user", "OPENAI_API_KEY", "sk-alice");
    const forBob = await readKeys({ workingRoot: box.root, principal: bob, principals: "multi", trust: untrusted }, noLaunch);
    const forAlice = await readKeys({ workingRoot: box.root, principal: alice, principals: "multi", trust: untrusted }, noLaunch);
    expect(forBob.keys.OPENAI_API_KEY).toBeUndefined();
    expect(forAlice.keys.OPENAI_API_KEY).toBe("sk-alice");
    expect(existsSync(join(box.home, ".flow-state/.env"))).toBe(false);
  });

  it("splits by tenant and org, not by user id alone", async () => {
    await writeKey({ workingRoot: box.root, principal: alice, trust: untrusted }, "user", "K", "t1");
    const otherTenant = await readKeys({ workingRoot: box.root, principal: { ...alice, tenantId: "t2" }, trust: untrusted }, noLaunch);
    const noOrg = await readKeys({ workingRoot: box.root, principal: { tenantId: "t1", userId: "alice" }, trust: untrusted }, noLaunch);
    expect(otherTenant.keys.K).toBeUndefined();
    expect(noOrg.keys.K).toBeUndefined();
  });

  it("throws on a multi-principal read with no principal, rather than read the host user's keys", async () => {
    box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-host\n" });
    await expect(readKeys({ workingRoot: box.root, principals: "multi", trust: trusted }, noLaunch)).rejects.toThrow(/no principal/);
  });

  it("reads no user scope for principal: null", async () => {
    box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-host\n" });
    const { keys } = await readKeys({ workingRoot: box.root, principal: null, principals: "multi", trust: trusted }, noLaunch);
    expect(keys.OPENAI_API_KEY).toBeUndefined();
  });
});

describe("writeKey", () => {
  it("refuses a folder write on an untrusted folder, writing nothing", async () => {
    await expect(writeKey({ workingRoot: box.root, trust: untrusted }, "folder", "K", "v")).rejects.toThrow(/not a trusted folder/);
    expect(existsSync(join(box.root, ".flow-state"))).toBe(false);
    expect(existsSync(join(box.home, ".flow-state/trust.json"))).toBe(false);
  });

  it("sets, replaces and removes one key, keeping other lines and writing 0600", async () => {
    box.plant(box.home, { ".flow-state/.env": "# mine\nA=1\nB=2\n" });
    const from = { workingRoot: box.root, trust: untrusted };
    await writeKey(from, "user", "A", "one");
    await writeKey(from, "user", "C", "3");
    await writeKey(from, "user", "B", null);
    const file = join(box.home, ".flow-state/.env");
    expect(readFileSync(file, "utf8")).toBe("# mine\nA=one\nC=3\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("refuses a value that wouldn't read back, before writing", async () => {
    const from = { workingRoot: box.root, trust: untrusted };
    await expect(writeKey(from, "user", "A", "a # b")).rejects.toThrow(/doesn't read back/);
    expect(existsSync(join(box.home, ".flow-state/.env"))).toBe(false);
  });
});
