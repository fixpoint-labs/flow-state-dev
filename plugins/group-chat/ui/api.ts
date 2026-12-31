/** Group Chat's data as its screens read and change it, and who is on the team. Written again here: a screen can't import `kit/`. */
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { useLive, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { type Chat, type Group, PATIENCE_MS, teammateOf } from "./rules";

export const FLOW = "group-chat";
export const HOST = "group-chat.host";

export const useChats = () => useLive<{ chats: readonly Chat[] }>(FLOW, "chats");

const COLORS = ["coral", "amber", "mint", "teal", "iris", "orchid", "rose", "slate"];
/** A teammate as a chat draws it. */
export interface Person {
  readonly id: string;
  readonly name: string;
  /** What it is called everywhere, when that isn't its name in this chat. */
  readonly usual?: string;
  readonly about: string;
  readonly color: string;
  /** The flow it runs on, which its turns are read and stopped through. Empty for one who has left the team. */
  readonly flow: string;
  /** Offered when someone is picked for a chat. */
  readonly offered: boolean;
}
/** The color a teammate has everywhere in Workstation: its own, else the one its id picks. */
function colorOf(id: string, color: unknown): string {
  if (typeof color === "string" && COLORS.includes(color)) return color;
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length]!;
}
const lastPart = (id: string) => id.slice(id.lastIndexOf(".") + 1);

export interface Team {
  readonly ready: boolean;
  readonly all: readonly Person[];
  /** A teammate by id. One who has left keeps a name to be drawn by. */
  readonly of: (id: string) => Person;
}
export function useTeammates(): Team {
  const roster = useTeam();
  return useMemo(() => {
    const all = (roster ?? [])
      .filter(({ id }) => id !== HOST)
      .map((one): Person => ({ id: one.id, name: one.name ?? lastPart(one.id), about: one.description ?? "", color: colorOf(one.id, one.settings.color), flow: one.flow, offered: one.userSession !== "none" }));
    return { ready: roster !== undefined, all, of: (id) => all.find((one) => one.id === id) ?? { id, name: lastPart(id), about: "", color: colorOf(id, undefined), flow: "", offered: false } };
  }, [roster]);
}

/** Everyone as a chat knows them: by its own ids, with the names and instructions the user gave them there. */
export function inChat(team: Team, { setup }: Pick<Group, "setup">): Team["of"] {
  return (id) => {
    const one = team.of(teammateOf(id));
    const { name = "", instructions = "" } = setup[id] ?? {};
    return { ...one, id, ...(name === "" ? {} : { name, usual: one.name }), about: instructions || one.about };
  };
}

/** Run an action of the chat `id` in its own conversation: resolves once it is done, and rejects with why not, in words for the user. */
export async function act(client: Client, id: string, action: string, input: Record<string, unknown> = {}): Promise<void> {
  const sent = await client.flow(FLOW).send(action, input, { sessionId: id });
  const done = await sent.result({ pollMs: 100 });
  const refused = (done.output as { refused?: string } | undefined)?.refused;
  if (refused !== undefined) throw new Error(refused);
  if (done.status !== "completed") throw new Error(done.error?.message ?? "That didn't work. Try again.");
}
export function useAct(id: string) {
  const client = useClient();
  return useCallback((action: string, input?: Record<string, unknown>) => act(client, id, action, input), [client, id]);
}

/** Open a chat with `group` in it, and answer with its id. Nothing is said in it yet. */
export async function openChat(client: Client, group: Group): Promise<string> {
  const { id } = await client.flow(FLOW).createSession({ state: { workerId: HOST } });
  try {
    await act(client, id, "open", { ...group });
  } catch (error) {
    await client.sessions.delete(id).catch(() => undefined);
    throw error;
  }
  return id;
}
export async function deleteChat(client: Client, id: string): Promise<void> {
  await act(client, id, "remove");
  await client.sessions.delete(id);
}

const RUNNING = new Set(["in_progress", "suspended"]);
/** What a chat that should be moving waits for in vain: turns that ended without a word reaching it, or never end. One that waits for the user isn't among them. `undefined` when it is fine. */
async function lostIn(client: Client, chat: Chat): Promise<readonly string[] | undefined> {
  const now = Date.now();
  const lost: string[] = [];
  for (const turn of chat.turns) {
    if (now - turn.at < 8_000) continue;
    // Sent, but to nowhere yet: the app closed in between.
    if (turn.session === "") {
      if (now - turn.at > 60_000) lost.push(turn.message);
      continue;
    }
    const request = (await client.sessions.requests(turn.session, { limit: 20 })).find(({ id }) => id === turn.request);
    if (request === undefined || !RUNNING.has(request.status) || (request.status === "in_progress" && now - turn.at > PATIENCE_MS)) lost.push(turn.message);
  }
  if (lost.length > 0) return lost;
  const { state } = chat.round;
  if (chat.turns.length > 0 || (state !== "choosing" && state !== "answering") || now - chat.lastAt < 20_000) return undefined;
  return (await client.sessions.requests(chat.id, { limit: 5 })).some(({ status }) => RUNNING.has(status)) ? undefined : [];
}
/** Whether a chat should be moving. */
const moving = ({ turns, round }: Chat) => turns.length > 0 || round.state === "choosing" || round.state === "answering";

/**
 * Take up chats that were cut off, as when Workstation closed while someone was answering. Only the
 * list beside the page does: Workstation keeps it mounted, even folded, wherever the user is.
 */
export function useTakeUp(chats: readonly Chat[] | undefined): void {
  const client = useClient();
  const current = useRef(chats);
  current.current = chats;
  const any = chats?.some(moving) ?? false;
  useEffect(() => {
    if (!any) return;
    // Seen lost once, a turn may only just have ended: it is taken up when it still is the next time.
    const seen = new Set<string>();
    const look = async () => {
      for (const chat of current.current?.filter(moving) ?? []) {
        const lost = await lostIn(client, chat).catch(() => undefined);
        if (lost === undefined) {
          seen.delete(chat.id);
        } else if (!seen.has(chat.id)) {
          seen.add(chat.id);
        } else {
          seen.delete(chat.id);
          await act(client, chat.id, "resume", { lost: [...lost] }).catch(() => undefined);
        }
      }
    };
    const timer = setInterval(() => void look(), 4_000);
    return () => clearInterval(timer);
  }, [any, client]);
}
