/**
 * UX Studio's page (`workstation.pages`). Workstation draws the bar above it, with the title. `item` says what is open:
 * nothing for the front page, `new` for it with the keyboard in its box, `archived`, a brainstorm's id, or `<brainstorm>.<idea>`.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Button, Loading, Problem, Screen, Split, SplitToggle, useSplit, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { All } from "./all";
import { useBrainstorm } from "./api";
import { BrainstormScreen } from "./brainstorm";
import { Chat } from "./chat";
import { IdeaScreen } from "./idea";
import { ideaOf } from "./rules";
import "./ux-studio.css";

export default function MainPage({ item, ...links }: WorkstationLinks & { item?: string }) {
  const [brainstorm, idea] = (item ?? "").split(".");
  return (
    <div className="ux-page">
      <Screen accent="iris" className="ux-root">
        {brainstorm === undefined || ["", "new", "archived"].includes(brainstorm) ? <All key={String(brainstorm === "archived")} archived={brainstorm === "archived"} asked={brainstorm === "new"} {...links} /> : <One key={brainstorm} id={brainstorm} idea={idea} {...links} />}
      </Screen>
    </div>
  );
}

/** One brainstorm or one of its ideas, and beside it the conversation with UX Studio. */
function One({ id, idea: open, openPage, openTask, openTeammate }: { id: string; idea: string | undefined } & WorkstationLinks) {
  const { held, gone, failed, refresh } = useBrainstorm(id);
  const split = useSplit("ux-studio");
  const [called, setCalled] = useState(0);
  const top = useRef<HTMLSpanElement>(null);
  // Each opens at its top. Before the screen itself goes to where the user left it.
  useLayoutEffect(() => {
    top.current?.scrollIntoView();
  }, [open]);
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
  const talk = () => {
    split.showSide();
    setCalled((now) => now + 1);
  };
  const toggle = held.one.sample ? null : <SplitToggle split={split}>UX Studio</SplitToggle>;
  const work = (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      {idea === undefined ? <BrainstormScreen held={held} toggle={toggle} onTalk={talk} openPage={openPage} openTask={openTask} openTeammate={openTeammate} /> : <IdeaScreen key={idea.id} held={held} toggle={toggle} onTalk={talk} idea={idea} openPage={openPage} />}
    </>
  );
  if (held.one.sample) return work;
  return (
    <Split
      split={split}
      label="Conversation"
      title={<strong>UX Studio</strong>}
      back={idea === undefined ? "Ideas" : "Idea"}
      side={
        <Chat
          held={held}
          idea={idea}
          called={called}
          openTask={openTask}
          onSet={(key) => {
            split.showMain();
            if (idea !== undefined) openPage("ux-studio", id);
            // Once the brainstorm is drawn, when an idea was open.
            setTimeout(() => document.getElementById(`ux-${key}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), idea === undefined ? 0 : 120);
          }}
        />
      }
    >
      <span ref={top} className="ux-top" />
      {work}
    </Split>
  );
}
