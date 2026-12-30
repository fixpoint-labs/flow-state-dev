/**
 * UX Studio's page (`workstation.pages`). Workstation draws the bar above it, with the title. `item` says what is open:
 * nothing for every brainstorm, `new`, a brainstorm's id, or `<brainstorm>.<idea>`.
 */
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { All } from "./all";
import { useBrainstorm } from "./api";
import { BrainstormScreen } from "./brainstorm";
import { IdeaScreen } from "./idea";
import { New } from "./new";
import { ideaOf } from "./rules";
import "./ux-studio.css";

export default function MainPage({ item, ...links }: WorkstationLinks & { item?: string }) {
  const [brainstorm, idea] = (item ?? "").split(".");
  return (
    <Screen accent="iris" className="ux-root ux-page">
      {brainstorm === undefined || brainstorm === "" ? <All {...links} /> : brainstorm === "new" ? <New {...links} /> : <One key={brainstorm} id={brainstorm} idea={idea} {...links} />}
    </Screen>
  );
}

function One({ id, idea: open, openPage, openTask, openTeammate }: { id: string; idea: string | undefined } & WorkstationLinks) {
  const { held, gone, failed, refresh } = useBrainstorm(id);
  if (held === undefined)
    return gone ? (
      <div className="wsp-note">
        <span>This brainstorm was deleted.</span>
        <Button onClick={() => openPage("ux-studio")}>All brainstorms</Button>
      </div>
    ) : failed === undefined ? (
      <Loading />
    ) : (
      <Problem onRetry={refresh}>This brainstorm didn't load.</Problem>
    );
  const idea = open === undefined ? undefined : ideaOf(held.one, open);
  return (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      {idea === undefined ? <BrainstormScreen held={held} openPage={openPage} openTask={openTask} openTeammate={openTeammate} /> : <IdeaScreen key={idea.id} held={held} idea={idea} openPage={openPage} />}
    </>
  );
}
