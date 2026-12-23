/** An invented rival for the `rival-watch` tests: a small site whose pages change when told to, and the model that reads the change. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { callTool, say } from "./example-plugin-host";

/** Tallyfern's pricing page. Every company here is made up. */
export function pricing({ free = true, pro = "$19", updated = "December 1, 2026", teams = "12,431", swap = false } = {}): string {
  const perks = ["<li>Every report</li>", "<li>Hand over to your accountant</li>"];
  return `<!doctype html><html><head><title>Pricing</title><style>p{}</style></head><body><nav><a href="/">Home</a></nav>
    <h1>Simple pricing for small shops</h1><p>Trusted by ${teams} teams</p>
    ${free ? "<section><h2>Free</h2><p>$0</p><p>For trying it out</p><ul><li>1 shop</li><li>50 receipts a month</li></ul></section>" : ""}
    <section><h2>Pro</h2><p>${pro} per user, billed monthly</p><ul>${(swap ? perks.reverse() : perks).join("")}</ul></section>
    <section><h2>Team</h2><p>$49 per user, billed monthly</p><p>Shared books and a person to call</p></section>
    <p>Last updated ${updated}</p><footer>Tallyfern</footer></body></html>`;
}

type Answer = { status: number; body: string; location?: string; wait?: number };
export interface Rival {
  url: (path: string) => string;
  set: (path: string, body: string) => void;
  fail: (path: string, status: number) => void;
  redirect: (path: string, to: string) => void;
  /** Let the page at `path` take `ms` to answer. */
  slow: (path: string, ms: number) => void;
  /** How many times any page was asked for. */
  asked: () => number;
  close: () => Promise<void>;
}
/** Serve the rival's site on this computer, and let the plugin read it there. */
export async function serveRival(): Promise<Rival> {
  const pages = new Map<string, Answer>([
    ["/pricing", { status: 200, body: pricing() }],
    ["/other", { status: 200, body: "<h1>Ostrelle keeps your stock straight</h1><p>Count it once, sell it anywhere, and never run out of flour again.</p>" }],
    ["/login", { status: 200, body: "<h1>Sign in</h1><p>Enter your email address and your password to go on to the page that you asked for.</p>" }],
  ]);
  let asked = 0;
  const server = createServer(async (request, response) => {
    asked += 1;
    const page = pages.get(new URL(request.url!, "http://x").pathname) ?? { status: 404, body: "Not found" };
    if (page.wait !== undefined) await new Promise((over) => setTimeout(over, page.wait));
    response.writeHead(page.status, { "content-type": "text/html; charset=utf-8", ...(page.location === undefined ? {} : { location: page.location }) });
    response.end(page.body);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RIVAL_WATCH_TEST_HOSTS = host;
  return {
    url: (path) => `http://${host}${path}`,
    set: (path, body) => void pages.set(path, { status: 200, body }),
    fail: (path, status) => void pages.set(path, { status, body: "Sorry" }),
    redirect: (path, to) => void pages.set(path, { status: 302, body: "", location: to }),
    slow: (path, wait) => void pages.set(path, { ...pages.get(path)!, wait }),
    asked: () => asked,
    close: () => {
      delete process.env.RIVAL_WATCH_TEST_HOSTS;
      return new Promise((closed) => server.close(() => closed()));
    },
  };
}

/** A model that reads a change as the plugin asks, answers a teammate's turn with `draft`, and gives memory nothing. */
export function readerModel({ fail = false, fetches = "", matters = true, draft = "Hello bakers. Our free plan stays." } = {}): { resolver: ModelResolver; prompts: string[]; tools: number[] } {
  const prompts: string[] = [];
  const tools: number[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const all = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (all.includes("competitor's web page")) {
      prompts.push(all);
      tools.push(options.tools?.length ?? 0);
      // Taken in by the page, it asks for a tool it was never given.
      if (fetches !== "") return callTool("fetch", { url: fetches });
      if (fail) throw new Error("The model is away.");
      return say(JSON.stringify({ headline: matters ? "Tallyfern dropped its free plan." : "Tallyfern tidied its page.", matters, why: "New shops can no longer start with them for nothing.", kind: "plan", response: "Write a short email to trial users saying our free plan stays." }));
    }
    return (options.tools ?? []).length === 0 ? say('{"items":[]}') : say(draft);
  };
  const model: GeneratorModel = { modelId: "scripted/rival-watch", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), prompts, tools };
}
