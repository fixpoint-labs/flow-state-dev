// FIX-3227 (open 2, decided: a secret made at each start).
/**
 * The start secret: a random value the restart parent makes once per `start`,
 * writes to a file only the operator's account reads, puts in the address it
 * opens and in the launcher's `ready` event, and hands to each server it
 * starts. The admin flow's guarded actions and routes, and its settings and
 * key writes where the host signs nobody in, take a request only when it
 * carries the value as {@link APP_START_SECRET_HEADER}, so another account on
 * this computer, which reaches the local port but not the file, is refused.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { APP_START_SECRET_HEADER, APP_START_SECRET_PARAM } from "./contract";

/** The file in the app's data root the start secret is written to, at mode 0600. */
export const START_SECRET_FILE = "start-secret";

/** A new start secret: 32 random bytes, URL-safe. */
export function makeStartSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** Write `secret` to `file`, readable and writable by this account alone (0600), replacing the last start's. */
export async function writeStartSecret(file: string, secret: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await atomicWriteFile(file, `${secret}\n`, { mode: 0o600 });
}

/**
 * Whether `headers` carry `secret` as {@link APP_START_SECRET_HEADER}, compared in constant time
 * (over both values' digests, so a length differs in no time either). `false` when the host holds
 * no secret, or the request sends none.
 */
export function carriesStartSecret(headers: Headers | undefined, secret: string | undefined): boolean {
  const sent = headers?.get(APP_START_SECRET_HEADER) ?? null;
  if (secret === undefined || secret === "" || sent === null) return false;
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(sent), digest(secret));
}

/** `url` with `secret` as the address parameter the page reads ({@link APP_START_SECRET_PARAM}): the address `start` opens or prints. */
export function startAddress(url: string, secret: string): string {
  const address = new URL(url);
  address.searchParams.set(APP_START_SECRET_PARAM, secret);
  return address.href;
}
