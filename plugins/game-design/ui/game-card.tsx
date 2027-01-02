/** The card Game Maker puts in a conversation when it opens a version there. */
import { createContext, type ReactNode, useContext } from "react";
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, useGame } from "./api";
import { PluginIcon } from "./icon";
import type { Game, Version } from "./rules";
import { openNextOn } from "./place";
import "./game-design.css";

interface Item {
  readonly value: { readonly game: string; readonly version: string };
}
type OpenPage = (key: string, item?: string) => void;

/** In another conversation: the whole card, which opens the game's page. */
export default function GameCard({ item, openPage }: { item: Item; openPage: OpenPage }) {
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
          <Words title={held.game.title}>{stands(version)}</Words>
          <Button look={version.state === "ready" ? "primary" : undefined} onClick={() => (openNextOn(held.game, made), openPage(PAGE, id))}>
            {version.state === "ready" ? "Play and tune" : "Open"}
          </Button>
        </>
      )}
    </Screen>
  );
}
const Words = ({ title, children }: { title: string; children: ReactNode }) => (
  <div role="status">
    <strong>{title}</strong>
    <span>{children}</span>
  </div>
);
const stands = (version: Version): string => (version.state === "ready" ? `Version ${version.number}: ${version.title}` : version.state === "building" ? `Version ${version.number} is being built` : `Version ${version.number} didn’t work. ${version.why}`);

/** The game whose page a conversation stands on, and how to open one of its versions there. */
export const OnPage = createContext<{ readonly game: Game; readonly onOpen: (version: string, play: boolean) => void; readonly openPage: OpenPage } | undefined>(undefined);
/** Beside the game: one line, which opens the version on the page it stands on. */
export function LineCard({ item }: { item: Item }) {
  const page = useContext(OnPage)!;
  if (item.value.game !== page.game.id) return <GameCard item={item} openPage={page.openPage} />;
  const version = page.game.versions.find((one) => one.id === item.value.version);
  if (version === undefined) return <p className="gd-quiet">This version was deleted.</p>;
  const ready = version.state === "ready";
  return (
    <section className="gd-card" aria-label={`Version ${version.number}`}>
      <Words title={ready ? `Version ${version.number} is ready` : version.state === "building" ? `Building version ${version.number}` : `Version ${version.number} didn’t work`}>{ready ? version.title : version.state === "building" ? "Most take about a minute" : version.why}</Words>
      {version.state === "building" ? <i className="gd-busy" /> : <Button onClick={() => page.onOpen(version.id, ready)}>{ready ? "Play it" : "See it"}</Button>}
    </section>
  );
}
