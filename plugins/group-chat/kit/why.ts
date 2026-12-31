/** What the user is told when a step or a teammate's turn fails, in a line of its own: the first sentence of what went wrong, unless a key might be in it. */
import { containsSecret } from "@flow-state-dev/core";

export function why(error: unknown): string {
  const failure = typeof error === "string" ? error : error instanceof Error ? error.message : typeof (error as { message?: unknown } | null)?.message === "string" ? (error as { message: string }).message : "";
  // A model tried in a list fails with a line for each: the first one's own words say most.
  const said = /^ {2}\S+\/\S+: ([\s\S]*)$/m.exec(failure)?.[1] ?? failure;
  const first = said.replace(/\s+/g, " ").trim().split(/(?<=[.!?]) /)[0]!.slice(0, 200);
  return first === "" || containsSecret(said) ? "It didn't say why." : first;
}
