/**
 * The server process `teammates start` supervises: `main.js <appDir> [--host h] [--port n]`.
 * It tells its parent, over the IPC channel, when it is listening (`{ type: "ready", url }`) or why
 * it couldn't start (`{ type: "failed", message }`); `supervise.ts` says how each is read. Under a
 * supervisor, the Settings screen's Restart closes the server and exits with the restart code, and
 * each start that listens is recorded as the last good one (`recover.ts`).
 */
import { parseArgs } from "node:util";
import { errorText } from "@flow-state-dev/core/helpers";
import { recordGoodStart } from "./recover.ts";
import { serveApp, type ServedApp } from "./serve.ts";
import { RESTART_EXIT_CODE, type ServerMessage } from "./supervise.ts";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { host: { type: "string" }, port: { type: "string" }, "allow-unauthenticated": { type: "boolean" }, "sign-in": { type: "boolean" } },
    allowPositionals: true,
  });
  const appDir = positionals[0] ?? process.cwd();
  const supervised = process.send !== undefined;
  let served: ServedApp | undefined;
  const restart = () => {
    void (served?.close() ?? Promise.resolve()).finally(() => process.exit(RESTART_EXIT_CODE));
  };
  served = await serveApp(appDir, {
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(values.port === undefined ? {} : { port: Number(values.port) }),
    ...(values["allow-unauthenticated"] === true ? { allowUnauthenticated: true } : {}),
    ...(values["sign-in"] === true ? { signIn: true } : {}),
    ...(supervised ? { restart } : {}),
  });
  // The Kits screen names a kit whose screens didn't build; so does the terminal, for whoever started it.
  for (const entry of Object.values(served.app.screens.urls)) {
    if ("error" in entry) process.stderr.write(`teammates: a kit's screens didn't build: ${entry.error}\n`);
  }
  recordGoodStart(served.app.settings.appDir, served.app.kits);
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
