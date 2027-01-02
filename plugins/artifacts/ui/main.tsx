/** Artifacts: the list of everything kept, or one of them. */
import { useCallback, useState } from "react";
import { Button, Loading, Problem, Screen, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useList } from "./api";
import { ListView } from "./list-view";
import { TemplateView } from "./template-view";
import { talkIn } from "./rules";
import { isTemplate } from "./templates";
import { Viewer } from "./viewer";
import { USER_VOICE, UserVoiceView } from "./user-voice-view";
import "./artifacts.css";

/** In the address in place of an artifact's id: the list, with the form for something new open. With a template's id behind it, `new-t-1`, that one is chosen. */
const NEW = "new";
const newFrom = (template: string) => `${NEW}-${template}`;

/** What is opened starts at its beginning, wherever the list was scrolled to. */
const toTop = (node: HTMLElement | null) => {
  for (let up = node?.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
};

export function Artifacts({ open, onOpen, ...links }: WorkstationLinks & { open?: string; onOpen: (id?: string) => void }) {
  const { artifacts, making = [], failed, refresh } = useList();
  const act = useAct();
  const [problem, setProblem] = useState<string>();
  const top = useCallback(toTop, []);
  const sample = async (action: "loadSample" | "clearSample") => {
    setProblem(undefined);
    try {
      await act(action);
      refresh();
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  const asking = open === NEW || open?.startsWith(newFrom("")) === true;
  /** Something being made is open at its conversation, and stays there once it is made. */
  const session = talkIn(open);
  const back = () => {
    refresh();
    onOpen();
  };
  const backButton = (
    <Button look="quiet" className="af-back" onClick={back}>
      ‹ All artifacts
    </Button>
  );
  return (
    <Screen accent="teal" className="af-root" ref={top} key={open ?? ""}>
      {open !== undefined && isTemplate(open) ? (
        <TemplateView
          id={open}
          onUse={() => onOpen(newFrom(open))}
          onGone={back}
          back={backButton}
        />
      ) : open === USER_VOICE ? (
        <UserVoiceView back={backButton} />
      ) : open !== undefined && !asking ? (
        <Viewer
          {...links}
          id={session === undefined ? open : artifacts?.find((one) => one.chat === session)?.id}
          session={session}
          onMade={refresh}
          onOpen={onOpen}
          onBack={back}
        />
      ) : (
        <>
          {problem === undefined ? null : <Problem>{problem}</Problem>}
          {failed === undefined ? null : <Problem onRetry={refresh}>{artifacts === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
          {artifacts === undefined ? failed === undefined ? <Loading /> : null : <ListView artifacts={artifacts} making={making} asking={asking} from={asking ? open!.slice(newFrom("").length) : ""} openTask={links.openTask} onOpen={onOpen} onChanged={refresh} onSample={(action) => void sample(action)} />}
        </>
      )}
    </Screen>
  );
}
