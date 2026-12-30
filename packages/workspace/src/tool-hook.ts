// FIX-3453.
/**
 * One small program that Codex and Cursor each start after a tool returns, and
 * the private line from it to this server. Both agents can only start a
 * program, so it hands what the tool returned to the run's own server and
 * prints the text the server answers, in the shape that agent reads.
 *
 * - **Its whole code is in its command.** Codex runs it outside its sandbox and
 *   vouches for the command alone, so a file the command named could be written
 *   over by the run it watches.
 * - **It holds no key and decides nothing.** What to say is the server's. When
 *   it can't reach the server it says the text wasn't checked.
 * - **The address is the run's own**: a random path on this machine, closed
 *   with the run. The run's commands can see it, so a fooled agent can post a
 *   made-up record and raise a false flag; it can't read or clear one. Each costs a check, as
 *   running `gh` again would, so there is no count to run out of.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { utility } from "@flow-state-dev/core";

/** What an agent tells its hook. Codex and Cursor name some fields differently. */
export interface ToolHookFired {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { command?: unknown } | null;
  /** Codex: what the tool returned. */
  tool_response?: unknown;
  /** Cursor: the same, as JSON text. */
  tool_output?: unknown;
  /** Cursor: what a tool that failed returned. */
  error_message?: unknown;
}

/** One run's line from its hooks to this server. */
export interface ToolHook {
  /** What the agent's process must have in its environment for the hook to find this server. */
  readonly env: Record<string, string>;
  /** Whether a hook has reached this server yet: the sign that the agent loaded it. */
  heard(): boolean;
  close(): void;
}

/** The variable the run's address is in. */
const ADDRESS = "FSD_TOOL_HOOK";
/** How long an agent waits for its hook, in seconds: past it the text would be read with no line. */
export const TOOL_HOOK_TIMEOUT_S = 600;
/** The largest record read. Past it the hook says the text wasn't checked. */
const MAX_BYTES = 64 * 1024 * 1024;

/**
 * The hook. Only Node's own modules, by `node:` names, so nothing in the
 * folder it runs in is loaded. Without `"`, `$`, `\`, `%`, `!`, a backtick or a
 * line break, so both `sh` and `cmd` take it whole between double quotes.
 */
const CODE = [
  `const parts=[];process.stdin.on('data',(part)=>parts.push(part)).on('end',()=>{`,
  `const record=Buffer.concat(parts);let fired={};try{fired=JSON.parse(record)}catch{}`,
  `const say=(text)=>{if(text)console.log(JSON.stringify(fired.hook_event_name==='PostToolUse'?{hookSpecificOutput:{hookEventName:'PostToolUse',additionalContext:text}}:{additional_context:text}))};`,
  `const lost=()=>say(fired.hook_event_name==='sessionStart'?'':'About what '+fired.tool_name+' just returned. ${utility.outsideTextLine({ verdict: "unchecked" })}');`,
  `try{require('node:http').request(process.env.${ADDRESS},{method:'POST',agent:false},(answer)=>{let text='';`,
  `answer.setEncoding('utf8').on('data',(part)=>{text+=part}).on('error',lost).on('end',()=>answer.statusCode===200?say(text):lost())`,
  `}).on('error',lost).end(record)}catch{lost()}})`,
].join("");

/** The command that starts the hook: fixed, whatever the run, so an agent that vouches for commands can vouch for it. */
export const TOOL_HOOK_COMMAND = `"${process.execPath}" -e "${CODE}"`;

/** Open one run's line. `answer` gives the text to add beside what a tool returned, or `undefined` for none. */
export async function openToolHook(answer: (fired: ToolHookFired) => Promise<string | undefined>): Promise<ToolHook> {
  const path = `/${randomBytes(24).toString("hex")}`;
  let heard = false;
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== path) return void response.writeHead(404).end();
    heard = true;
    void recordOf(request)
      .then((fired) => (fired.hook_event_name === "sessionStart" ? undefined : answer(fired)))
      .then(
        (text) => response.end(text ?? ""),
        () => response.writeHead(500).end(),
      );
  });
  // An agent waits up to TOOL_HOOK_TIMEOUT_S for a check; the server mustn't hang up first.
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  server.unref();
  return {
    env: { [ADDRESS]: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}` },
    heard: () => heard,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function recordOf(request: IncomingMessage): Promise<ToolHookFired> {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    if ((bytes += part.length) > MAX_BYTES) throw new Error("the record is too large");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8")) as ToolHookFired;
}
