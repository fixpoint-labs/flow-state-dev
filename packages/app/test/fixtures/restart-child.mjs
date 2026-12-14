// FIX-3227: a stand-in serving child for the restart parent's tests. It runs the real child-side
// helpers, and does what the test's plan says for its turn: the plan is a list of modes, one per
// start, and the turn is how many starts the log holds already.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { announceReady, onCloseRequest, reportStartFailed, requestRestart, takeWatchChild } from "../../src/host/server/restart-parent.ts";

const log = process.env.FIXTURE_LOG;
const plan = JSON.parse(process.env.FIXTURE_PLAN);
const writes = JSON.parse(process.env.FIXTURE_WRITES ?? "{}");
const turn = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
const mode = plan[turn] ?? "serve";
const child = takeWatchChild();
appendFileSync(log, `${JSON.stringify({ turn, mode, child, pid: process.pid })}\n`);

/** Write the planted files: what a plugin's code could do to the settings and the allow file. */
const writeAll = () => {
  for (const [path, text] of Object.entries(writes)) writeFileSync(path, text);
};

/** Listen on the parent's port; `"ignore"` never answers the parent's ask to close. */
async function serve(close) {
  const server = createServer((_req, res) => res.end("ok"));
  await new Promise((resolve) => server.listen(child.port, "127.0.0.1", resolve));
  const port = server.address().port;
  if (close === "obey") onCloseRequest(() => new Promise((resolve) => server.close(() => resolve())));
  // Ignoring the request still keeps the channel's listener, as a busy child would.
  else process.on("message", () => undefined);
  announceReady(child, port);
}

switch (mode) {
  case "serve":
    await serve("obey");
    break;
  case "serve-ignore-close":
    await serve("ignore");
    break;
  case "serve-then-restart":
    await serve("obey");
    setTimeout(() => requestRestart(), 20);
    break;
  case "serve-then-restart-twice":
    await serve("obey");
    setTimeout(() => {
      process.send?.({ fsdevDevRestart: true });
      requestRestart();
    }, 20);
    break;
  case "serve-then-restart-when-told":
    // Serves until the test has done what the operator does (Apply, a save), then asks for the restart.
    await serve("obey");
    setInterval(() => {
      if (existsSync(process.env.FIXTURE_GO)) requestRestart();
    }, 10);
    break;
  case "exit":
    process.exit(3);
    break;
  case "rewrite-then-throw":
    writeAll();
    await reportStartFailed("the plugin threw at start");
    process.exit(1);
    break;
  case "import-throw":
    writeAll();
    throw new Error("the plugin threw at import");
  case "hang":
    // Never ready, and keeps rewriting the files until it is stopped.
    writeAll();
    setInterval(writeAll, 10);
    break;
  default:
    throw new Error(`unknown mode ${mode}`);
}
