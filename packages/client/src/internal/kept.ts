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
