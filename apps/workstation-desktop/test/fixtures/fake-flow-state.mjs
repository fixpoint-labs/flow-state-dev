// A stand-in `flow-state` command for the window's tests: what it reports over the launcher channel
// is the test's plan (FAKE_PLAN), and it records what it was run with (FAKE_LOG).
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const plan = process.env.FAKE_PLAN ?? "ready";
const record = (line) => appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(line)}\n`);
record({ argv: process.argv.slice(2), launcher: process.env.FSDEV_LAUNCHER ?? null, electron: process.env.ELECTRON_RUN_AS_NODE ?? null });
const send = (event) => process.send?.({ fsdevLauncher: event });

if (process.argv[2] === "init") {
  process.on("message", (message) => {
    record({ answer: message.fsdevLauncherAnswer });
    process.exit(0);
  });
  send({ event: "ask", question: "Trust this folder? Its settings, keys and commands will be used? [y/N] ", said: ["workstation folder: /x"] });
} else {
  const server = createServer((_req, res) => res.end("page"));
  server.listen(Number(process.argv[process.argv.indexOf("--port") + 1]), "127.0.0.1", () => {
    const port = server.address().port;
    const url = plan === "ready-elsewhere" ? `http://example.com:${port}/` : plan === "ready-other-port" ? `http://127.0.0.1:${port + 1}/` : `http://127.0.0.1:${port}/`;
    if (plan === "exit-early") process.exit(4);
    send({ event: "ready", port, url, ...(process.env.FAKE_SECRET === undefined ? {} : { startSecret: process.env.FAKE_SECRET }) });
    if (plan === "restart") setTimeout(() => send({ event: "restarting" }), 50);
  });
  // The restart parent stops when its launcher closes the channel; `ignore-close` doesn't.
  process.on("disconnect", () => {
    record({ closed: true });
    if (plan !== "ignore-close") process.exit(0);
  });
}
