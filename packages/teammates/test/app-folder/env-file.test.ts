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
  it("is written readable by its owner only, since it holds keys", () => {
    const dir = folder();
    updateEnvFile(dir, { OPENAI_API_KEY: "sk-1" });
    expect(statSync(join(dir, ".env.local")).mode & 0o777).toBe(0o600);
  });

  it("changes one key and keeps the comments and the other keys where they were", () => {
    const dir = folder();
    writeFileSync(join(dir, ".env.local"), "# my keys\nA=1\nOPENAI_API_KEY=old\nB=2\n");
    updateEnvFile(dir, { OPENAI_API_KEY: "new", A: undefined, C: "has spaces and \"quotes\"" });
    expect(readFileSync(join(dir, ".env.local"), "utf8")).toBe('# my keys\nOPENAI_API_KEY=new\nB=2\nC="has spaces and \\"quotes\\""\n');
    expect(readEnvFile(dir)).toMatchObject({ OPENAI_API_KEY: "new", B: "2" });
  });

  it("never replaces a variable the environment already has: a container's setting wins over the folder", () => {
    const dir = folder();
    updateEnvFile(dir, { OPENAI_API_KEY: "from-file", OTHER: "x" });
    const env: NodeJS.ProcessEnv = { OPENAI_API_KEY: "from-env" };
    expect(loadEnvFile(dir, env)).toEqual(["OTHER"]);
    expect(env.OPENAI_API_KEY).toBe("from-env");
  });
});
