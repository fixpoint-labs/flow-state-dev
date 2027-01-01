/**
 * UX Studio's page (`workstation.pages`). Workstation draws the bar above it, with the title. `item` says what is open:
 * nothing for every brainstorm, `new`, `archived`, a brainstorm's id, or `<brainstorm>.<idea>`.
 */
import { useState } from "react";
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { All } from "./all";
import { useBrainstorm } from "./api";
import { BrainstormScreen } from "./brainstorm";
import { Chat } from "./chat";
import { IdeaScreen } from "./idea";
import { New } from "./new";
import { ideaOf } from "./rules";
import "./ux-studio.css";

export default function MainPage({ item, ...links }: WorkstationLinks & { item?: string }) {
  const [brainstorm, idea] = (item ?? "").split(".");
  return (
    <div className="ux-page">
      <Screen accent="iris" className="ux-root">
        {brainstorm === undefined || brainstorm === "" || brainstorm === "archived" ? <All key={brainstorm} archived={brainstorm === "archived"} {...links} /> : brainstorm === "new" ? <New {...links} /> : <One key={brainstorm} id={brainstorm} idea={idea} {...links} />}
      </Screen>
    </div>
  );
}

const SIDE = "ux-studio.side";
const SideIcon = () => (
  <svg viewBox="0 0 16 16" width="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
    <path d="M10 2.7v10.6" />
  </svg>
);

/** One brainstorm or one of its ideas, and beside it the conversation with UX Studio. */
function One({ id, idea: open, openPage, openTask, openTeammate }: { id: string; idea: string | undefined } & WorkstationLinks) {
  const { held, gone, failed, refresh } = useBrainstorm(id);
  const [side, setSide] = useState(() => localStorage.getItem(SIDE) !== "closed");
  /** Where only one of the two fits, whether that is the conversation. */
  const [over, setOver] = useState(false);
  const [called, setCalled] = useState(0);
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
  const show = (to: boolean) => {
    setSide(to);
    if (to) localStorage.removeItem(SIDE);
    else localStorage.setItem(SIDE, "closed");
  };
  const talk = () => {
    show(true);
    setOver(true);
    setCalled((now) => now + 1);
  };
  const says = side ? "Hide the conversation" : "Show the conversation";
  const toggle = held.one.sample ? null : (
    <>
      <Button className="ux-if-wide" aria-pressed={side} aria-label={says} title={says} onClick={() => show(!side)}>
        <SideIcon />
      </Button>
      <Button className="ux-if-narrow" onClick={() => setOver(true)}>
        Conversation
      </Button>
    </>
  );
  const work = (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      {idea === undefined ? <BrainstormScreen held={held} toggle={toggle} onTalk={talk} openPage={openPage} openTask={openTask} openTeammate={openTeammate} /> : <IdeaScreen key={idea.id} held={held} toggle={toggle} onTalk={talk} idea={idea} openPage={openPage} />}
    </>
  );
  if (held.one.sample) return work;
  return (
    <div className="ux-wide" data-side={side ? "open" : "closed"} data-over={over || undefined}>
      {/* Each opens at its top. */}
      <div key={idea?.id ?? ""} className="ux-work">{work}</div>
      <aside className="ux-beside" aria-label="Conversation">
        <header>
          <Button look="quiet" className="ux-if-narrow" onClick={() => setOver(false)}>
            ‹ {idea === undefined ? "Ideas" : "Idea"}
          </Button>
          <strong>UX Studio</strong>
        </header>
        <Chat
          held={held}
          idea={idea}
          called={called}
          openTask={openTask}
          onSet={(key) => {
            setOver(false);
            if (idea !== undefined) openPage("ux-studio", id);
            // Once the brainstorm is drawn, when an idea was open.
            setTimeout(() => document.getElementById(`ux-${key}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), idea === undefined ? 0 : 120);
          }}
        />
      </aside>
    </div>
  );
}
