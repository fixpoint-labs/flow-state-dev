/**
 * A command run on a terminal of its own, for one that asks before it acts and refuses to ask a pipe:
 * `script`, which macOS and Linux both have, gives it one.
 */
import { spawn } from "node:child_process";
import { stopProcessGroup } from "./server.mts";

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** Run `command` on a terminal, answering `yes` to each question that ends `[y/N]`. Its output, and its exit code. */
export async function onTerminal(command: readonly string[], options: { cwd: string; env: Record<string, string>; ms?: number }): Promise<{ code: number | null; output: string }> {
  const args = process.platform === "darwin" ? ["-q", "/dev/null", ...command] : ["-qec", command.map(quoted).join(" "), "/dev/null"];
  const child = spawn("script", args, { cwd: options.cwd, env: options.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  let answered = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => {
    output += chunk.toString();
    for (const asked = output.split("[y/N]").length - 1; answered < asked; answered += 1) child.stdin.write("y\n");
  });
  const late = setTimeout(() => stopProcessGroup(child), options.ms ?? 120_000);
  const code = await new Promise<number | null>((done, failed) => {
    child.once("error", failed);
    child.once("close", done);
  });
  clearTimeout(late);
  return { code, output };
}
