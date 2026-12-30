// FIX-3227: a stand-in serving child for the restart parent's tests. It runs the real child-side
// helpers, and does what the test's plan says for its turn: the plan is a list of modes, one per
// start, and the turn is how many starts the log holds already.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { announceReady, onCloseRequest, reportSettingsApplied, reportStartFailed, requestRestart, takeStartSecret, takeWatchChild } from "../../src/host/server/restart-parent.ts";

const log = process.env.FIXTURE_LOG;
const plan = JSON.parse(process.env.FIXTURE_PLAN);
const writes = JSON.parse(process.env.FIXTURE_WRITES ?? "{}");
const turn = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
const mode = plan[turn] ?? "serve";
const child = takeWatchChild();
appendFileSync(log, `${JSON.stringify({ turn, mode, child, pid: process.pid })}\n`);
// A child its parent marked asks for the start secret, as the host's child does, and notes it beside the log.
if (child?.startSecret === true) writeFileSync(join(dirname(log), `secret-${turn}`), await takeStartSecret());

/** Write the planted files: what a plugin's code could do to the settings and the allow file. */
const writeAll = () => {
  for (const [path, text] of Object.entries(writes)) writeFileSync(path, text);
};

/** Resolve once `path` exists. */
const appears = async (path) => {
  while (!existsSync(path)) await new Promise((resolve) => setTimeout(resolve, 10));
};
/**
 * Resolve once the parent has counted a child ready, which the test notes beside the log. The parent
 * asks the port first, so a child that waits a set time can ask for its restart before it counts.
 */
const countedReady = () => appears(join(dirname(log), "counted-ready"));

/** Listen on the parent's port; `"ignore"` never answers the parent's request to close. */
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
    await countedReady();
    requestRestart();
    break;
  case "serve-apply-then-restart": {
    // Takes a save that applies with no restart, as the admin flow does, then asks for a restart.
    await serve("obey");
    await countedReady();
    const { folder, path, text } = JSON.parse(process.env.FIXTURE_APPLIES);
    writeFileSync(path, text);
    reportSettingsApplied(folder, text);
    requestRestart();
    break;
  }
  case "serve-misreport-then-restart": {
    // Sends reports of applied settings that aren't in the shape the parent takes, then asks for a restart.
    await serve("obey");
    await countedReady();
    for (const fsdevSettingsApplied of [null, "text", {}, { folder: 1, text: "{}" }, { folder: "x", text: null }]) process.send?.({ fsdevSettingsApplied });
    requestRestart();
    break;
  }
  case "exit-after-applying": {
    // Saves and reports it applied, but fails before it is ready.
    const { folder, path, text } = JSON.parse(process.env.FIXTURE_APPLIES);
    writeFileSync(path, text);
    await new Promise((resolve) => process.send({ fsdevSettingsApplied: { folder, text } }, resolve));
    process.exit(3);
    break;
  }
  case "serve-then-restart-twice":
    await serve("obey");
    await countedReady();
    process.send?.({ fsdevDevRestart: true });
    requestRestart();
    break;
  case "serve-then-restart-when-told":
    // Serves until the test has done what the operator does (Apply, a save), then asks for the restart.
    await serve("obey");
    await appears(process.env.FIXTURE_GO);
    requestRestart();
    break;
  case "serve-then-restart-saving-late": {
    // Asks for the restart by message, then takes a save while it drains: the last good child
    // accepting a write after the request and before it exits.
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise((resolve) => server.listen(child.port, "127.0.0.1", resolve));
    onCloseRequest(async () => {
      const late = JSON.parse(process.env.FIXTURE_LATE_SAVE);
      await new Promise((resolve) => setTimeout(resolve, 100));
      writeFileSync(late.path, late.text);
      await new Promise((resolve) => server.close(() => resolve()));
    });
    announceReady(child, server.address().port);
    await countedReady();
    process.send?.({ fsdevDevRestart: true });
    break;
  }
  case "ask-restart-early":
    // Asks for a restart before it ever reports ready, then waits to be stopped.
    onCloseRequest(async () => undefined);
    process.send?.({ fsdevDevRestart: true });
    setInterval(() => undefined, 1000);
    break;
  case "slow-ready": {
    // Reports ready only after FIXTURE_READY_DELAY ms, and never answers the request to close.
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise((resolve) => server.listen(child.port, "127.0.0.1", resolve));
    process.on("message", () => undefined);
    setTimeout(() => announceReady(child, server.address().port), Number(process.env.FIXTURE_READY_DELAY));
    break;
  }
  case "fake-ready-then-exit":
    // Says it is ready on the parent's port without listening on it, then exits.
    announceReady(child, child.port);
    setTimeout(() => process.exit(0), 500);
    break;
  case "wrong-port-ready": {
    // Serves, but on a port of its own choosing, and reports that one.
    const server = createServer((_req, res) => res.end("not the app"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.on("message", () => undefined);
    announceReady(child, server.address().port);
    break;
  }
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
