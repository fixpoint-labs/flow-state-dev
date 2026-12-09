/**
 * The server process `teammates start` supervises: `main.js <appDir> [--host h] [--port n]`.
 * It tells its parent, over the IPC channel, when it is listening (`{ type: "ready", url }`) or why
 * it couldn't start (`{ type: "failed", message }`), and exits with {@link RESTART_EXIT_CODE} when
 * the app asks to be started again (`supervise.ts` says how each is read).
 */
import { parseArgs } from "node:util";
import { errorText } from "@flow-state-dev/core/helpers";
import { serveApp } from "./serve.ts";
import type { ServerMessage } from "./supervise.ts";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { host: { type: "string" }, port: { type: "string" }, "allow-unauthenticated": { type: "boolean" } },
    allowPositionals: true,
  });
  const appDir = positionals[0] ?? process.cwd();
  const served = await serveApp(appDir, {
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    ...(values["allow-unauthenticated"] === true ? { allowUnauthenticated: true } : {}),
  });
  tell({ type: "ready", url: served.url, port: served.port });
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
