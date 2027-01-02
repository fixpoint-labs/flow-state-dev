/** The game's own conversation with Game Maker, beside it, and the older ones its versions were built in. */
import { Chat as Shared } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { LineCard } from "./game-card";
import { aheadOf, MAKER, notesFor, pastOf, type Version } from "./rules";

// The card says what came of the last three.
const TOOLS = {
  listGameDesigns: ["looking up your games", "looked up your games"],
  readGameDesign: ["reading the version", ""],
  startGameDesign: ["starting a game", "started a game"],
  changeGameDesign: ["opening a new version", ""],
  buildGameDesign: ["building the game", ""],
} as const;
const CARDS = { "game-design:game": LineCard };

/** What the next version is made from, when that isn't plain: the version, and what the user did to it. */
function startsFrom(held: Held, version: Version): string | undefined {
  if (version.state !== "ready") return undefined;
  const ahead = aheadOf(version).length;
  const numbers = Object.keys(version.changes.values).length;
  const notes = notesFor(held.game, version).length;
  const some = (count: number, one: string) => (count === 0 ? [] : [count === 1 ? one : `${count} ${one}s`]);
  const uses = [...some(ahead, "rule"), ...some(numbers, "number"), ...some(notes, "note")];
  const last = held.game.versions.filter((one) => one.state === "ready").at(-1);
  if (uses.length === 0 && last?.id === version.id) return undefined;
  const list = uses.length < 2 ? uses.join("") : `${uses.slice(0, -1).join(", ")} and ${uses.at(-1)}`;
  return `From version ${version.number}${list === "" ? "" : `, with your ${list}`}`;
}

/** `past`: a version whose older conversation is shown instead. What is written there goes on in the game's own. */
export function Chat({ held, version, past, onSaid, onBusy }: { held: Held; version: Version; past: Version | undefined; onSaid: () => void; onBusy: (busy: boolean) => void }) {
  const { game } = held;
  const old = past === undefined ? undefined : pastOf(game, past);
  const about = startsFrom(held, version);
  return (
    <Shared
      key={old ?? "own"}
      worker={MAKER}
      sessionId={old ?? (held.opening ? undefined : game.chat)}
      draftId={`game-design.${game.id}`}
      reply={old === undefined ? held.reply : undefined}
      onSend={async (text, files) => {
        const reply = await held.say(version.id, text, files);
        if (old === undefined) return reply;
        held.show(reply);
        onSaid();
      }}
      cards={CARDS}
      toolWords={TOOLS}
      onBusy={old === undefined ? onBusy : undefined}
      placeholder="What should it do differently?"
      about={about}
      empty={
        <div className="gd-empty">
          <strong>Work on it with Game Maker</strong>
          <p>Say what should be different. It builds the next version from the one you have open, reads your notes, and keeps the numbers you set.</p>
        </div>
      }
    />
  );
}
