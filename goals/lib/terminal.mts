/**
 * A command run on a terminal of its own, for one that asks before it acts and refuses to ask a pipe:
 * `script` gives it one on Linux. On macOS `script` refuses a pipe on its own stdin, so there it is
 * `expect`, which macOS ships.
 */
import { spawn } from "node:child_process";
import { stopProcessGroup } from "./server.mts";

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** The same run and the same answers, for macOS's `expect`; it exits with the command's own code. */
const expectScript = (command: readonly string[]) => [
  "set timeout -1",
  `spawn -noecho ${command.map((word) => `"${word.replace(/[\\$[\]"]/g, "\\$&")}"`).join(" ")}`,
  "expect -ex {[y/N]} { send \"y\\r\"; exp_continue } eof",
  "exit [lindex [wait] 3]",
].join("\n");

/** Run `command` on a terminal, answering `yes` to each question that ends `[y/N]`. Its output, and its exit code. */
export async function onTerminal(command: readonly string[], options: { cwd: string; env: Record<string, string>; ms?: number }): Promise<{ code: number | null; output: string }> {
  const mac = process.platform === "darwin";
  const [program, args] = mac ? ["/usr/bin/expect", ["-c", expectScript(command)]] as const : ["script", ["-qec", command.map(quoted).join(" "), "/dev/null"]] as const;
  const child = spawn(program, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  let answered = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => {
    output += chunk.toString();
    if (mac) return;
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
