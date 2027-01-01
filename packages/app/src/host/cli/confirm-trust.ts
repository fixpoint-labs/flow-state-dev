/**
 * Trust's one confirmation (the epic's A1): `init` asks the operator, on a
 * terminal or in the window of a launcher that started it over its launcher
 * channel, whether to trust a folder, and records it with `grantTrust` only
 * on yes, or on `--trust`. Without a terminal and without `--trust`, the
 * folder stays untrusted and `init` says how to trust it later.
 *
 * A trusted folder with a kit whose `trustedOnly` values aren't confirmed (they
 * changed since the grant, A1 (b), or the kit is new to it) is asked about
 * again, with that kit's values as the folder holds them; `--trust` accepts
 * them. A grant always covers every kit passed.
 *
 * An app's `init` (`createAppCli`) and `fsdev init` both call it; nothing else
 * grants trust.
 */
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { getAt, readSettingsFile } from "../../settings";
import { grantTrust, resolveTrust, trustedOnlyHashes, type TrustedKit } from "../../trust";
import { isKitConfirmed } from "../../where";
import { trustedOnlyValues } from "../../trusted-only";

/** The question `init` puts on a terminal. */
const TRUST_QUESTION = "Trust this folder? Its settings, keys and commands will be used";

/** How {@link confirmTrust} asks, and what it was told. */
export interface ConfirmTrustOptions {
  readonly workingRoot: string;
  /**
   * Every kit the host reads settings for: the grant hashes their `trustedOnly`
   * values. A keys-only caller (fsdev) passes `[]`, and then a changed value
   * never asks again: it reads none.
   */
  readonly kits: readonly TrustedKit[];
  /** `--trust`: confirmed on the command line. */
  readonly trust: boolean;
  /** Ask the operator; resolves with their answer. Absent: there is no terminal to ask on. */
  readonly prompt?: (question: string) => Promise<string>;
  /** The command that trusts the folder later, for the line printed when it stays untrusted. */
  readonly trustCommand: string;
  readonly write: (line: string) => void;
  /** What else trusting the folder does, said before the question or the grant. Absent: nothing else. */
  readonly grantNote?: string;
}

/** What {@link confirmTrust} did. */
export type TrustOutcome = "already" | "granted" | "declined" | "unasked";

/**
 * Ask, then grant or leave the folder as it is.
 *
 * @throws Error when the trust record or the folder's settings file can't be read.
 */
export async function confirmTrust(o: ConfirmTrustOptions): Promise<TrustOutcome> {
  const now = await resolveTrust(o.workingRoot, o.kits);
  // Each kit whose key the grant didn't record, or whose values changed since: a plugin added after the grant counts.
  const unconfirmed = now.trusted ? o.kits.filter((kit) => !isKitConfirmed(now, kit)) : [];
  const changed = unconfirmed.length > 0;
  if (now.trusted && !changed) {
    o.write(`${o.workingRoot} is trusted.`);
    return "already";
  }
  // Read before the values are shown: the yes covers these, not what the file says once it is given.
  const confirmed = trustedOnlyHashes(join(o.workingRoot, FLOW_STATE_DIR), o.kits);
  const values = changed ? heldValues(o.workingRoot, unconfirmed) : {};
  if (changed) {
    o.write(`${o.workingRoot} is trusted, but values only a trusted folder may set are not confirmed (changed since, or new). They now read:`);
    for (const [key, value] of Object.entries(values)) o.write(`  ${key} = ${JSON.stringify(value)}`);
    o.write(`Until you confirm them, the app uses your own settings or the defaults for these.`);
  }
  if (o.grantNote !== undefined) o.write(o.grantNote);
  let yes = o.trust;
  if (!yes && o.prompt !== undefined) yes = /^y(es)?$/i.test((await o.prompt(`${TRUST_QUESTION}? [y/N] `)).trim());
  if (!yes) {
    o.write(
      o.prompt === undefined && !o.trust
        ? `${o.workingRoot} is not trusted: there is no terminal to ask on. Its settings that run commands, and its keys, stay unused. Trust it with: ${o.trustCommand}`
        : `${o.workingRoot} stays as it was. Trust it later with: ${o.trustCommand}`,
    );
    return o.prompt === undefined ? "unasked" : "declined";
  }
  await grantTrust(o.workingRoot, o.kits, confirmed);
  o.write(`${o.workingRoot} is trusted.`);
  return "granted";
}

/** The `trustedOnly` values `kits` read from the folder's `settings.json` now, by dotted key. */
function heldValues(workingRoot: string, kits: readonly TrustedKit[]): Record<string, unknown> {
  let file: Record<string, unknown>;
  try {
    file = readSettingsFile(join(workingRoot, FLOW_STATE_DIR));
  } catch {
    return {};
  }
  const values: Record<string, unknown> = {};
  for (const kit of kits) {
    const path = (kit.key ?? kit.kitName).split(".");
    Object.assign(values, trustedOnlyValues(kit.configSchema, getAt(file, path), path));
  }
  return values;
}

/**
 * A prompt on the terminal, writing its question to `output`, for
 * {@link ConfirmTrustOptions.prompt}. `undefined` when stdin or `output` isn't a
 * terminal: then there is nobody to ask, and trust needs `--trust`.
 */
export function terminalPrompt(output: NodeJS.WriteStream): ((question: string) => Promise<string>) | undefined {
  if (process.stdin.isTTY !== true || output.isTTY !== true) return undefined;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
}
