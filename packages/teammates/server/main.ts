/**
 * The server process `teammates start` supervises: `main.js <appDir> [--port n] [--open] [--sign-in]`.
 * It tells its parent, over the IPC channel, when it is listening (`{ type: "ready", url }`) or why
 * it couldn't start (`{ type: "failed", message }`); `supervise.ts` says how each is read. Under a
 * supervisor, the Settings screen's Restart closes the server and exits with the restart code, and
 * each start that listens is recorded as the last good one (`recover.ts`). Only a start that never
 * listened reports `failed`.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { errorText } from "@flow-state-dev/core/helpers";
import { recordGoodStart } from "./recover.ts";
import type { DevServer } from "@flow-state-dev/fsdev";
import { startServer } from "./start.ts";
import { RESTART_EXIT_CODE, type ServerMessage } from "./supervise.ts";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { port: { type: "string" }, open: { type: "boolean" }, "sign-in": { type: "boolean" } },
    allowPositionals: true,
  });
  const appDir = positionals[0] ?? process.cwd();
  const supervised = process.send !== undefined;
  let server: DevServer | undefined;
  const restart = () => {
    void (server?.close() ?? Promise.resolve()).finally(() => process.exit(RESTART_EXIT_CODE));
  };
  server = await startServer(appDir, {
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    open: values.open === true,
    ...(values["sign-in"] === true ? { signIn: true } : {}),
    ...(supervised ? { restart } : {}),
  });
  // The server listens: this start is good whether or not it can be recorded. A failure here is
  // logged, never reported as a failed start, which would have the supervisor undo a working change.
  await recordGoodStart(resolve(appDir)).catch((error: unknown) => {
    process.stderr.write(`teammates: couldn't record this start as the last good one: ${errorText(error)}\n`);
  });
  tell({ type: "ready", url: server.url, port: Number(new URL(server.url).port) });
}

function tell(message: ServerMessage): void {
  if (process.send !== undefined) process.send(message);
  else if (message.type === "ready") process.stderr.write(`Teammates is running at ${message.url}\n`);
}

main().catch((error: unknown) => {
  const message = errorText(error);
  tell({ type: "failed", message });
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
  // A server that never listened has nothing to drain; stores a failed start opened close with the process.
  setTimeout(() => process.exit(1), 100).unref();
});
