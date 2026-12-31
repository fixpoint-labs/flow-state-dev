/** Which pages a running app has: only the ports its own processes listen on, never one it merely prints. */
import { execFile } from "node:child_process";
import { request } from "node:http";
import { promisify } from "node:util";

const run = promisify(execFile);
export interface Page {
  readonly port: number;
  /** The loopback addresses it answers on, as an address names them. */
  readonly on: readonly string[];
  /** It answers with a page, not only with data. */
  readonly html: boolean;
}

/** The processes under `root`, itself among them. */
async function under(root: number): Promise<number[]> {
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,pgid="], { maxBuffer: 1 << 24 });
  const all = stdout.trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number) as [number, number, number]);
  const mine = new Set([root]);
  for (let before = 0; before !== mine.size; ) {
    before = mine.size;
    for (const [pid, parent, group] of all) if (mine.has(parent) || mine.has(group)) mine.add(pid);
  }
  return [...mine];
}
/** The ports `root` and what it started listen on. A computer without `lsof` has only the port it was given to go by. */
async function listening(root: number, given: number): Promise<number[]> {
  try {
    // It exits 1 when one of the processes has nothing open, and still answers for the rest.
    const { stdout } = await run("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", (await under(root)).join(","), "-Fn"], { timeout: 5_000 }).catch((error: { code?: unknown; stdout?: string }) => {
      if (error.code === "ENOENT") throw error;
      return { stdout: error.stdout ?? "" };
    });
    return [...new Set([...stdout.matchAll(/^n.*:(\d+)$/gm)].map(([, port]) => Number(port)))];
  } catch {
    return [given];
  }
}
/** What answers there: a page, or a redirect to one; anything else over HTTP; or nothing. */
const answers = (host: string, port: number): Promise<"page" | "data" | undefined> =>
  new Promise((done) => {
    const sent = request({ host, port, path: "/", headers: { accept: "text/html", host: `localhost:${port}` }, timeout: 10_000 }, (answer) => {
      answer.destroy();
      const code = answer.statusCode ?? 0;
      done((code >= 300 && code < 400) || (answer.headers["content-type"] ?? "").includes("text/html") ? "page" : "data");
    });
    sent.on("error", () => done(undefined)).on("timeout", () => (sent.destroy(), done(undefined))).end();
  });

/** Where the app answers: pages first, and of those the port it was given. */
export async function pagesOf(root: number, given: number): Promise<Page[]> {
  const found = await Promise.all(
    (await listening(root, given)).map(async (port) => {
      const [four, six] = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
      return { port, on: [...(four ? ["127.0.0.1"] : []), ...(six ? ["[::1]"] : [])], html: four === "page" || six === "page" };
    }),
  );
  const rank = ({ port, html }: Page) => (html ? 0 : 2) + (port === given ? 0 : 1);
  return found.filter((page) => page.on.length > 0).sort((a, b) => rank(a) - rank(b) || a.port - b.port);
}
