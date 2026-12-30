// The goal's stand-in, planted in the gap between the restart parent picking `start`'s port and
// its serving child binding it (FIX-3156 signal a). Loaded with `--import` through NODE_OPTIONS,
// which the window passes on to the command. Only `start`'s restart parent acts: in it, the first
// server that listens is the port reservation, and once it closes, this writes the port to
// GOAL_STANDIN_FILE and waits until the goal's stand-in process says it holds the port, so the
// child is spawned only after it does. Everywhere else it does nothing.
import { existsSync, writeFileSync } from "node:fs";
import net from "node:net";

const file = process.env.GOAL_STANDIN_FILE;
const restartParent = file !== undefined && process.env.FSDEV_DEV_WATCH_CHILD === undefined && process.argv.includes("start");
if (restartParent) {
  const listen = net.Server.prototype.listen;
  let planted = false;
  net.Server.prototype.listen = function (...args) {
    if (!planted) {
      planted = true;
      let port;
      this.once("listening", () => (port = this.address().port));
      this.once("close", () => {
        writeFileSync(file, String(port));
        const sleep = new Int32Array(new SharedArrayBuffer(4));
        for (const end = Date.now() + 10_000; !existsSync(`${file}.held`) && Date.now() < end; ) Atomics.wait(sleep, 0, 0, 20);
      });
    }
    return listen.apply(this, args);
  };
}
