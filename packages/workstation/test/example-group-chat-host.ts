/** What the Group Chat tests share: a model that plays the one who chooses and every teammate, and one user's hands on a chat. */
import { viewRef, type Client } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { expect } from "vitest";
import type { Chat, Group } from "../../../plugins/group-chat/ui/rules";
import { say } from "./example-plugin-host";

export const SLUG = "group-chat";
export const WRITER = "teammates.writer";
export const RESEARCHER = "teammates.researcher";

type Messages = readonly { readonly role: string; readonly content?: unknown }[];
const words = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content));
export interface Call {
  /** `chooser`, or the teammate's name. */
  readonly who: string;
  readonly tools: readonly string[];
  /** What it read after its instructions, one entry for each message. */
  readonly read: readonly string[];
  /** Those of them it reads as its own words. */
  readonly own: readonly string[];
  /** Fires when the user stops the turn. */
  readonly signal?: AbortSignal;
}
interface Script {
  /** Ids of who speaks next, given what the chooser read. */
  readonly choose?: (text: string) => readonly string[];
  /** What it says, or a tool it calls. */
  readonly answer?: (who: string, call: Call) => string | GeneratorModelResult | Promise<string | GeneratorModelResult>;
  /** Called once a teammate wrote the first word of what it says; the rest follows when it is done. */
  readonly writing?: () => Promise<void>;
  /** Called when the app saves its memory of an answer, which goes on once it is done. */
  readonly remembering?: () => Promise<void>;
}

/** A model that chooses and answers as `script` says. Memory's own calls get an empty answer. */
export function group(script: Script): { resolver: ModelResolver; calls: Call[]; models: Set<string> } {
  const calls: Call[] = [];
  const models = new Set<string>();
  const play = (id: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const messages = options.messages as Messages;
      const system = messages.filter(({ role }) => role === "system").map(({ content }) => words(content)).join("\n");
      const chooser = system.includes("who speaks next in a group chat");
      const read = messages.filter(({ role }) => role !== "system").map(({ content }) => words(content));
      if (!chooser && (options.tools ?? []).length === 0) {
        await script.remembering?.();
        return say('{"items":[]}');
      }
      const call: Call = { who: chooser ? "chooser" : (/You are ([^,.]+)[,.]/.exec(system)?.[1] ?? "?"), tools: (options.tools ?? []).map(({ name }) => name).sort(), read, own: messages.filter(({ role }) => role === "assistant").map(({ content }) => words(content)), signal: options.signal };
      calls.push(call);
      if (!chooser) {
        const answer = (await script.answer?.(call.who, call)) ?? `${call.who} says hello.`;
        return typeof answer === "string" ? say(answer) : answer;
      }
      models.add(id);
      return say(JSON.stringify({ next: (script.choose?.(read.join("\n")) ?? []).map((one) => ({ id: one, why: "knows it" })) }));
    };
    if (script.writing === undefined) return { modelId: `scripted/${id}`, generate: step, generateStep: step };
    async function* streamStep(options: Parameters<typeof step>[0]) {
      const full = await step(options);
      const [first = "", ...rest] = (full.text ?? "").split(/(?<= )/);
      if (first !== "") yield { type: "text_delta" as const, textDelta: first };
      if ((options.tools ?? []).length > 0) await script.writing!();
      if (rest.length > 0) yield { type: "text_delta" as const, textDelta: rest.join("") };
      yield { type: "finish" as const, finishReason: full.finishReason, fullResult: full };
    }
    return { modelId: `scripted/${id}`, generate: step, generateStep: step, streamStep } as GeneratorModel;
  };
  return { resolver: Object.assign((id: string) => play(id), { resolveId: (id: string) => id }) as ModelResolver, calls, models };
}

/** Chooses `people` for a line of the user's, and nobody after an answer. */
export const once = (...people: readonly string[]) => (text: string) => (text.includes("The last line is from the user") ? people : []);

export const read = async <T>(client: Client, view: string, input: object = {}): Promise<T> => (await client.view(viewRef(SLUG, view), input as never)).value as T;
export const chatsOf = async (client: Client): Promise<readonly Chat[]> => (await read<{ chats: Chat[] }>(client, "chats")).chats;

export type Shown = { readonly type: string; readonly value: Record<string, any> };
/** One chat as its page drives it. */
export function chatAs(client: Client, id: string) {
  const flow = client.flow(SLUG);
  const act = async (action: string, input: object = {}) => {
    const { id: request } = (await flow.send(action, input as never, { sessionId: id } as never)) as { id: string };
    const { refused } = ((await flow.request(request).result()) as { output?: { refused?: string } }).output ?? {};
    return refused;
  };
  const now = async () => (await chatsOf(client)).find((one) => one.id === id)!;
  return {
    id,
    act,
    now,
    say: (message: string) => act("respond", { message }),
    /** Wait until nobody has the word and nobody is next. */
    settled: async () => {
      await expect.poll(async () => { const { round, turns } = await now(); return `${round.state === "done" || round.state === "held" ? "settled" : round.state} ${turns.length}`; }, { timeout: 15_000 }).toBe("settled 0");
      return now();
    },
    /** What the chat shows: the user's lines as `user`, and this plugin's entries. */
    shown: async (): Promise<readonly Shown[]> => {
      const requests = await client.sessions.requests(id, { includeItems: true } as never);
      const items = requests.flatMap((one) => ((one as unknown as { items?: any[] }).items ?? []).map((item) => ({ ...item, at: (one as { startedAt?: number; createdAt?: number }).startedAt ?? (one as { createdAt?: number }).createdAt ?? 0 }))).sort((a, b) => a.at - b.at);
      return items.flatMap((item): Shown[] =>
        item.type === "message" && item.role === "user"
          ? [{ type: "user", value: { text: item.content.map((part: { text?: string }) => part.text ?? "").join("") } }]
          : item.type === "data" && String(item.dataType).startsWith("group-chat:")
            ? [{ type: String(item.dataType).slice("group-chat:".length), value: item.value }]
            : [],
      );
    },
  };
}

/** Open a chat as the page does: a conversation of the plugin's teammate, then who is in it. */
export async function openChat(client: Client, people: readonly string[], title = "", setup: Group["setup"] = {}) {
  const { id } = (await client.flow(SLUG).createSession({ state: { workerId: "group-chat.host" } } as never)) as { id: string };
  const chat = chatAs(client, id);
  return { ...chat, opened: await chat.act("open", { title, people, setup }) };
}
