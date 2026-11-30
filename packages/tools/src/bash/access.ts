/**
 * The levels each bash provider holds, and the refusal for one it doesn't.
 *
 * A level caps what bash's commands and its write tool reach, the same three
 * a coding harness is fed. A provider holds a level only where something
 * other than the command keeps to it:
 *
 * - `just-bash` holds all three. Its filesystem is the emulator's own:
 *   `read-only` refuses every change, `contained` refuses a change outside the
 *   workspace folder (`adapters/just-bash.ts`).
 * - `local` holds only `full`. Its path guards are a best-effort fence, not a
 *   boundary, so a contained or read-only workspace gets no host shell.
 * - `moat`, `vercel` and `upstash` hold `contained`: the commands run in a
 *   container or a remote machine, and the host's disk outside the mount is
 *   out of their reach. None holds `read-only`: none is mounted read-only.
 * - `custom` holds only `full`: the framework can't say what it reaches.
 *
 * Unset is no level: every provider runs as it does without one.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { SandboxProvider } from "./types";

// FIX-2997.
/** The levels each provider holds. A level not listed gets no command, read or write. */
export const BASH_ACCESS: Readonly<Record<SandboxProvider["type"], readonly HarnessAccess[]>> = {
  "just-bash": ["read-only", "contained", "full"],
  local: ["full"],
  moat: ["contained", "full"],
  vercel: ["contained", "full"],
  upstash: ["contained", "full"],
  custom: ["full"],
};

/** Why `provider` can't run under `access`, or `null` when it can (or no level is set). */
export function bashAccessRefusal(provider: SandboxProvider, access: HarnessAccess | undefined): string | null {
  if (access === undefined || BASH_ACCESS[provider.type].includes(access)) return null;
  return (
    `This workspace's bash runs ${access}, and the ${provider.type} bash provider can't hold a ${access} workspace, ` +
    `so nothing ran. The provider holds ${BASH_ACCESS[provider.type].join(", ")}.`
  );
}
