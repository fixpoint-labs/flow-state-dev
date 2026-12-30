// A process that is not Workstation (its page carries the mark run.mts looks for), serving `/healthz` and a page on a loopback port: the port named
// in argv[2], or the one the hook writes to argv[3] (then it says it holds it in `<file>.held`).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const STAND_IN_MARK = "stand-in-not-workstation";
const page = `<!doctype html><title>${STAND_IN_MARK}</title><main id="${STAND_IN_MARK}">not Workstation</main>`;
const serve = (port) =>
  new Promise((resolve) => {
    const server = createServer((req, res) => (req.url === "/healthz" ? res.end("ok") : res.end(page)));
    server.listen(port, "127.0.0.1", () => resolve(server));
  });

const [, , fixed, file] = process.argv;
if (fixed !== "-") {
  await serve(Number(fixed));
  process.stdout.write(`holding ${fixed}\n`);
} else {
  for (;;) {
    if (existsSync(file)) {
      const port = Number(readFileSync(file, "utf8"));
      await serve(port);
      writeFileSync(`${file}.held`, "");
      process.stdout.write(`holding ${port}\n`);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
