/** The card Game Maker puts in a conversation when it opens a version there. */
import { useState } from "react";
import { useGame } from "./api";
import { Button, Loading, Problem } from "./shared/parts";
import { PluginIcon } from "./shared/icon";
import { GameWindow } from "./workspace";
import "./game-design.css";

export default function GameCard({ item }: { item: { value: { game: string; version: string } } }) {
  const { game: id, version: made } = item.value;
  const { held, gone, failed, refresh } = useGame(id);
  const [open, setOpen] = useState(false);
  const version = held?.game.versions.find((one) => one.id === made);
  return (
    <section className="gd-root gd-card" aria-label="A game">
      {gone || (held !== undefined && version === undefined) ? (
        <p className="gd-quiet">This version was deleted.</p>
      ) : held === undefined || version === undefined ? (
        failed === undefined ? <Loading label="Loading the game" /> : <Problem onRetry={refresh}>The game didn’t load.</Problem>
      ) : (
        <>
          <PluginIcon size={40} />
          <div role="status">
            <strong>{held.game.title}</strong>
            <span>{version.state === "ready" ? `Version ${version.number}: ${version.title}` : version.state === "building" ? `Version ${version.number} is being built` : `Version ${version.number} didn’t work. ${version.why}`}</span>
          </div>
          <Button look={version.state === "ready" ? "primary" : undefined} onClick={() => setOpen(true)}>
            {version.state === "ready" ? "Play and tune" : "Open"}
          </Button>
        </>
      )}
      {open ? <GameWindow id={id} first={made} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}
