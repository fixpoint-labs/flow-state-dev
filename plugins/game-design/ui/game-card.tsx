/** The card Game Maker puts in a conversation when it opens a version there. */
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, useGame } from "./api";
import { PluginIcon } from "./icon";
import { openNextOn } from "./workspace";
import "./game-design.css";

export default function GameCard({ item, openPage }: { item: { value: { game: string; version: string } }; openPage: (key: string, item?: string) => void }) {
  const { game: id, version: made } = item.value;
  const { held, gone, failed, refresh } = useGame(id);
  const version = held?.game.versions.find((one) => one.id === made);
  return (
    <Screen accent="iris" role="region" className="gd-root gd-card" aria-label="A game">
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
          <Button look={version.state === "ready" ? "primary" : undefined} onClick={() => (openNextOn(held.game, made), openPage(PAGE, id))}>
            {version.state === "ready" ? "Play and tune" : "Open"}
          </Button>
        </>
      )}
    </Screen>
  );
}
