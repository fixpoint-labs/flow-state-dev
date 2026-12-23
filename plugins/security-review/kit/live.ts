/** The live request: one GET to the user's own app on this computer. No sign-in, no redirects followed, nothing kept but what it showed. */
import { get } from "node:http";
import { randomBytes } from "node:crypto";
import { type Answer, appAddress, describeAnswer, judgeAnswer, type Kind, type Probe, Refused, requestFor, type Sent } from "../ui/rules";

const MOST_BYTES = 64_000;
const PATIENCE = 5_000;

/** One GET of `url`, always dialled as this computer whatever its name resolves to. */
function fetchOnce(url: URL, origin: string | null): Promise<Answer> {
  appAddress(url.origin);
  const dial = (host: string) =>
    new Promise<Answer>((done, fail) => {
      const request = get(
        { host, port: url.port === "" ? 80 : Number(url.port), path: `${url.pathname}${url.search}`, agent: false, headers: { host: url.host, accept: "*/*", "user-agent": "Teammates Security Review", ...(origin === null ? {} : { origin }) } },
        (response) => {
          let size = 0;
          const parts: Buffer[] = [];
          const finish = () => {
            clearTimeout(limit);
            const header = (name: string) => String(response.headers[name] ?? "");
            done({ status: response.statusCode ?? 0, type: header("content-type"), location: header("location"), allowOrigin: header("access-control-allow-origin"), allowCredentials: header("access-control-allow-credentials"), body: Buffer.concat(parts).toString("utf8") });
          };
          response.on("data", (part: Buffer) => {
            size += part.length;
            parts.push(part);
            if (size < MOST_BYTES) return;
            finish();
            request.destroy();
          });
          response.on("end", finish);
          response.on("error", fail);
        },
      );
      const limit = setTimeout(() => request.destroy(new Refused("Your app didn’t answer within five seconds.")), PATIENCE);
      request.on("error", (error) => {
        clearTimeout(limit);
        fail(error);
      });
    });
  if (url.hostname === "[::1]") return dial("::1");
  return dial("127.0.0.1").catch((error: NodeJS.ErrnoException) => {
    // Some tools listen on the other loopback address only.
    if (error.code !== "ECONNREFUSED" || url.hostname !== "localhost") throw error;
    return dial("::1").catch((other: NodeJS.ErrnoException) => {
      // Nothing there either, or this computer has no such address: the first answer is the useful one.
      throw other.syscall === "connect" ? error : other;
    });
  });
}

/** Send the one request that would show a hole of this kind, and say what it showed. `seen` is the address the user pressed Send on. */
export async function sendLive(kind: Kind, app: string, probe: Probe, seen: string): Promise<Sent> {
  const { url, origin } = requestFor(kind, app, probe);
  if (url !== seen) throw new Refused("The request changed in another window. Look at it again before you send it.");
  const words = `GET ${url}`;
  try {
    const answer = await fetchOnce(new URL(url), origin);
    // Some apps answer every address alike. An address that can't exist tells.
    const missing = kind === "signin" && answer.status >= 200 && answer.status < 300 ? await fetchOnce(new URL(`/sr-${randomBytes(6).toString("hex")}`, app), null).catch(() => null) : null;
    return { request: words, answer: describeAnswer(answer), ...judgeAnswer(kind, app, answer, missing) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const says = error instanceof Refused ? error.message : code === "ECONNREFUSED" ? `Nothing answers at ${app}. Start your app, then send it again.` : "Your app closed the connection without an answer.";
    return { request: words, answer: "No answer", result: "unclear", says };
  }
}
