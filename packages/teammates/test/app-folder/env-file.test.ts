/** An app folder's keys file: private, never overriding the real environment, and edited in place. */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnvFile, readEnvFile, updateEnvFile } from "../../server/env-file.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "teammates-env-"));
  dirs.push(dir);
  return dir;
};

describe("the keys file", () => {
  it("is written readable by its owner only, since it holds keys", async () => {
    const dir = folder();
    await updateEnvFile(dir, { OPENAI_API_KEY: "sk-1" });
    expect(statSync(join(dir, ".env.local")).mode & 0o777).toBe(0o600);
  });

  it("changes one key and keeps the comments and the other keys where they were", async () => {
    const dir = folder();
    writeFileSync(join(dir, ".env.local"), "# my keys\nA=1\nOPENAI_API_KEY=old\nB=2\n");
    await updateEnvFile(dir, { OPENAI_API_KEY: "new", A: undefined, C: "has spaces" });
    expect(readFileSync(join(dir, ".env.local"), "utf8")).toBe("# my keys\nOPENAI_API_KEY=new\nB=2\nC=has spaces\n");
    expect(readEnvFile(dir)).toEqual({ OPENAI_API_KEY: "new", B: "2", C: "has spaces" });
  });

  // A key is read back at every start: one that loses a character fails every call it signs.
  it("reads back every value it writes", async () => {
    const dir = folder();
    const values = { KEY: "sk-ant-api03-AbC_d-ef+/=", DOUBLE: 'a"b', BACKSLASH: "a\\b\\n", SINGLE: "it's", BOTH: `a"b'c`, SPACES: "has spaces", EQUALS: "a=b" };
    await updateEnvFile(dir, values);
    expect(readEnvFile(dir)).toEqual(values);
  });

  it("refuses, naming its key, a value that would read back as something else, and writes nothing", async () => {
    const dir = folder();
    writeFileSync(join(dir, ".env.local"), "A=1\n");
    for (const value of ["x # y", "  padded  ", "line 1\nline 2", '"quoted"']) {
      await expect(updateEnvFile(dir, { B: "x", C: value })).rejects.toThrow(/^C's value can't be kept in \.env\.local/);
    }
    expect(readFileSync(join(dir, ".env.local"), "utf8")).toBe("A=1\n");
  });

  it("never replaces a variable the environment already has: a container's setting wins over the folder", async () => {
    const dir = folder();
    await updateEnvFile(dir, { OPENAI_API_KEY: "from-file", OTHER: "x" });
    const env: NodeJS.ProcessEnv = { OPENAI_API_KEY: "from-env" };
    expect(loadEnvFile(dir, env)).toEqual(["OTHER"]);
    expect(env.OPENAI_API_KEY).toBe("from-env");
  });

  it("takes an empty variable for an unset one, as compose passes a key nobody filled in", async () => {
    const dir = folder();
    await updateEnvFile(dir, { TEAMMATES_PASSWORD: "from-file" });
    const env: NodeJS.ProcessEnv = { TEAMMATES_PASSWORD: "" };
    expect(loadEnvFile(dir, env)).toEqual(["TEAMMATES_PASSWORD"]);
    expect(env.TEAMMATES_PASSWORD).toBe("from-file");
  });
});
