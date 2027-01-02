/** The people of a chat, as the shared chat knows and draws them. */
import { ChatFace, type ChatPerson } from "@flow-state-dev/workstation/plugin-ui";
import type { Person } from "./api";
import { teammateOf } from "./rules";

/** A teammate's face, as everywhere in Workstation. */
export const Face = ({ who }: { who: Person }) => <ChatFace who={member(who)} />;
/** Someone as the shared chat knows them. */
export const member = ({ id, name }: Person): ChatPerson => ({ id, name, teammate: teammateOf(id) });
export function Faces({ people }: { people: readonly Person[] }) {
  return (
    <span className="gc-faces">
      {people.map((who) => (
        <Face key={who.id} who={who} />
      ))}
    </span>
  );
}

/** "Writer, Researcher and Chief of Staff" */
export const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
