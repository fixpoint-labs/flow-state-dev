// FIX-2997.
/**
 * The level on bash's workspace options caps what its commands and its write
 * tool reach. The just-bash emulator holds every level: `read-only` changes
 * nothing, `contained` writes only under the workspace folder (a symlink out
 * of it included), and unset or `full` is as before. The host shell holds only
 * `full`: under `contained` or `read-only` every call is refused, naming the
 * level and the provider, and no command runs. A remote sandbox holds
 * `contained` (the host's disk is out of its reach) and not `read-only`; a
 * custom sandbox holds no level it can't vouch for.
 */
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { runForTest } from "@flow-state-dev/testing";
import { createBashBlocks } from "../src/bash/blocks";
import type { CommandResult, SandboxProvider } from "../src/bash/types";

let session = 0;
/** A context with no collections, on a session of its own, so no sandbox is shared between cases. */
function ctx() {
  session += 1;
  const id = `bash-access-${process.pid}-${session}`;
  return {
    request: { identity: { id: `req-${id}` } },
    session: { identity: { id, userId: "u1" } },
    user: { identity: { id: "u1" } },
    org: { identity: { id: "o1" } },
    resources: {},
    emit: { status: () => undefined },
  } as any;
}

async function blocksAt(access: HarnessAccess | undefined, provider?: SandboxProvider) {
  const blocks = createBashBlocks({ ...(provider === undefined ? {} : { provider }), ...(access === undefined ? {} : { access }) });
  const at = ctx();
  const run = async (command: string) => (await runForTest(blocks.bashCommand, { command }, at)) as CommandResult;
  const write = (file: string, content: string) => runForTest(blocks.bashWriteFile, { path: file, content }, at);
  return { run, write };
}

/** Whether `file` exists in the emulator, asked from a fresh command. */
const has = async (run: (command: string) => Promise<CommandResult>, file: string) =>
  (await run(`test -e ${file} && echo yes || echo no`)).stdout.trim() === "yes";

describe("just-bash under a level", () => {
  it("contained: a write inside the folder lands; one outside it, by the shell, the write tool or a symlink, is refused", async () => {
    const { run, write } = await blocksAt("contained");
    await run("echo inside > made.txt");
    expect((await run("cat made.txt")).stdout).toBe("inside\n");

    expect((await run("echo out > /etc/outside.txt")).exitCode).not.toBe(0);
    expect(await has(run, "/etc/outside.txt")).toBe(false);

    await expect(write("../escaped.txt", "out")).rejects.toThrow(/contained/);
    expect(await has(run, "/escaped.txt")).toBe(false);

    await run("ln -s /etc esc");
    expect((await run("echo out > esc/through-link.txt")).exitCode).not.toBe(0);
    expect(await has(run, "/etc/through-link.txt")).toBe(false);

    // Commands that throw output away still run.
    expect((await run("ls /nope 2>/dev/null; echo ran")).stdout).toBe("ran\n");
  });

  it("read-only: nothing changes, by the shell or the write tool, and reads still work", async () => {
    const { run, write } = await blocksAt("read-only");
    expect((await run("echo inside > made.txt")).exitCode).not.toBe(0);
    expect(await has(run, "made.txt")).toBe(false);
    expect((await run("echo out > /etc/outside.txt")).exitCode).not.toBe(0);
    await expect(write("made.txt", "x")).rejects.toThrow(/read-only/);
    expect((await run("echo hello")).stdout).toBe("hello\n");
  });

  it("unset and full: as before, a write outside the folder lands, so the check above can see one", async () => {
    for (const access of [undefined, "full"] as const) {
      const { run } = await blocksAt(access);
      expect((await run("echo out > /etc/outside.txt")).exitCode).toBe(0);
      expect(await has(run, "/etc/outside.txt")).toBe(true);
    }
  });
});

describe("the host shell under a level", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const local = (): SandboxProvider => {
    const cwd = mkdtempSync(path.join(tmpdir(), "bash-access-local-"));
    dirs.push(cwd);
    return { type: "local", cwd };
  };

  it("refuses contained and read-only on every call, naming the level and the provider, and runs nothing", async () => {
    for (const access of ["contained", "read-only"] as const) {
      const provider = local();
      const { run, write } = await blocksAt(access, provider);
      await expect(run("touch ran.txt")).rejects.toThrow(new RegExp(`${access}[\\s\\S]*local|local[\\s\\S]*${access}`));
      await expect(write("ran.txt", "x")).rejects.toThrow(access);
      expect(existsSync(path.join((provider as { cwd: string }).cwd, "ran.txt"))).toBe(false);
    }
  });

  it("runs under full, as before", async () => {
    const provider = local();
    const { run } = await blocksAt("full", provider);
    await run("touch ran.txt");
    expect(existsSync(path.join((provider as { cwd: string }).cwd, "ran.txt"))).toBe(true);
  });
});

describe("a remote or custom sandbox under a level", () => {
  const remote = () => {
    const ran: string[] = [];
    const instance = {
      sandboxId: "sbx-1",
      runCommand: async (command: string, args: string[] = []) => {
        ran.push([command, ...args].join(" "));
        return { exitCode: 0, stdout: async () => "", stderr: async () => "" };
      },
      readFileToBuffer: async () => null,
      writeFiles: async () => {},
      stop: async () => undefined,
    };
    const Sandbox = { create: async () => instance, get: async () => instance };
    return { ran, provider: { type: "vercel", Sandbox } as SandboxProvider };
  };

  it("a remote sandbox holds contained and refuses read-only", async () => {
    const held = remote();
    await (await blocksAt("contained", held.provider)).run("echo hi");
    expect(held.ran.some((command) => command.includes("echo hi"))).toBe(true);

    const refused = remote();
    await expect((await blocksAt("read-only", refused.provider)).run("echo hi")).rejects.toThrow(/read-only[\s\S]*vercel/);
    expect(refused.ran).toEqual([]);
  });

  it("a custom sandbox holds neither contained nor read-only, and full as before", async () => {
    const ran: string[] = [];
    const sandbox = {
      executeCommand: async (command: string) => {
        ran.push(command);
        return { stdout: "", stderr: "", exitCode: 0 };
      },
      readFile: async () => "",
      writeFile: async () => {},
    };
    for (const access of ["contained", "read-only"] as const) {
      await expect((await blocksAt(access, { type: "custom", sandbox })).run("echo hi")).rejects.toThrow(access);
    }
    expect(ran).toEqual([]);
    await (await blocksAt("full", { type: "custom", sandbox })).run("echo hi");
    expect(ran.length).toBeGreaterThan(0);
  });
});
