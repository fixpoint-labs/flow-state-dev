/** The small things a chat is drawn with: faces, a teammate's words, and the dots that say someone is at it. */
import { ItemsRenderer, type ItemLine } from "@flow-state-dev/react";
import type { CSSProperties } from "react";
import type { Person } from "./api";

const initials = (name: string) =>
  name
    .split(/[\s-]+/)
    .filter((word) => word !== "" && word !== "of" && word !== "the")
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

/** A teammate's mark, in its color. The name is always beside it, so it is hidden from a screen reader. */
export function Face({ who, small }: { who: Person; small?: boolean }) {
  return (
    <span aria-hidden="true" className="gc-face" data-small={small || undefined} style={{ "--face": `var(--team-${who.color}-tile)` } as CSSProperties}>
      {initials(who.name)}
    </span>
  );
}
export function Faces({ people }: { people: readonly Person[] }) {
  return (
    <span className="gc-faces">
      {people.map((who) => (
        <Face key={who.id} who={who} small />
      ))}
    </span>
  );
}

/** "Writer, Researcher and Chief of Staff" */
export const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** A teammate's words, with their Markdown drawn as every reply in Workstation is. */
export function Said({ id, text }: { id: string; text: string }) {
  const line = { kind: "assistant", id, requestId: id, item: { id, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text }] } } as unknown as ItemLine;
  return <ItemsRenderer lines={[line]} />;
}

export const Dots = () => (
  <span aria-hidden="true" className="gc-dots">
    <i />
    <i />
    <i />
  </span>
);
