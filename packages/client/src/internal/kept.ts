/**
 * What a client last read, kept after the screen that read it closed, so the
 * next one to ask starts from it and reads behind it. In memory only, and by
 * client: a client acts for one user, so what one read is never shown to another.
 */

/** How many answers of one kind a client keeps; past it, the one kept longest ago goes. */
const MOST_KEPT = 200;

export class KeptByClient<T> {
  private readonly clients = new WeakMap<object, Map<string, T>>();

  get(client: object, key: string): T | undefined {
    return this.clients.get(client)?.get(key);
  }

  set(client: object, key: string, value: T): void {
    let kept = this.clients.get(client);
    if (kept === undefined) this.clients.set(client, (kept = new Map()));
    kept.delete(key);
    kept.set(key, value);
    if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
  }

  delete(client: object, key: string): void {
    this.clients.get(client)?.delete(key);
  }
}

/** What a value holds: `"some"`, `"none"` (`null`, an empty list or record, at whatever depth), or `undefined` for a number or a flag alone, which doesn't say. */
function holds(value: unknown): "some" | "none" | undefined {
  if (value === undefined || value === null || value === "") return "none";
  if (typeof value !== "object") return typeof value === "string" ? "some" : undefined;
  if (Array.isArray(value)) return value.length === 0 ? "none" : "some";
  const parts = Object.values(value).map(holds);
  if (parts.length === 0 || (parts.includes("none") && !parts.includes("some"))) return "none";
  return parts.includes("some") ? "some" : undefined;
}

/**
 * Whether an answer reads as "there is nothing": no list in it has a row and nothing in it is filled
 * (`[]`, `{ task: null }`, `{ wall: { ideas: [], rev: 3 }, now: 5 }`). Its own words and numbers don't
 * count, since a screen with nothing on it has settings too. Such an answer from before isn't shown:
 * only a fresh read can say it. It is told from the shape, so an empty screen whose answer also lists
 * something else (a team, say) isn't seen, and a wrong "nothing" costs one loading shape.
 */
export function saysNothing(answer: unknown): boolean {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return holds(answer) === "none";
  return holds(Object.fromEntries(Object.entries(answer).filter(([, part]) => typeof part !== "string" || part === ""))) === "none";
}
