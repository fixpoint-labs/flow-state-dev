/** The plugin's page (`workstation.pages`): the games, or the one named in the address. */
import { Screen } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE } from "./api";
import { Games } from "./games";
import { OneGame } from "./workspace";
import "./game-design.css";

export default function GamesPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  return item === undefined ? (
    <Screen accent="iris" className="gd-root gd-page gd-shelf">
      <Games onOpen={(id) => openPage(PAGE, id)} />
    </Screen>
  ) : (
    <Screen accent="iris" className="gd-root gd-page">
      <OneGame key={item} id={item} onLeave={() => openPage(PAGE)} />
    </Screen>
  );
}
