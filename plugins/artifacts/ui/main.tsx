/** Artifacts: the list of everything kept, or one of them. */
import { useCallback, useState } from "react";
import { useAct, useList } from "./api";
import { ListView } from "./list-view";
import { Viewer } from "./viewer";
import { errorText, type Links } from "./shared/page";
import { Loading, Problem } from "./shared/parts";
import "./artifacts.css";

/** In the address in place of an artifact's id: the list, with the form for something new open. */
const NEW = "new";

/** What is opened starts at its beginning, wherever the list was scrolled to. */
const toTop = (node: HTMLElement | null) => {
  for (let up = node?.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
};

export function Artifacts({ open, onOpen, ...links }: Links & { open?: string; onOpen: (id?: string) => void }) {
  const { artifacts, failed, refresh } = useList();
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
  return (
    <div className="af-root" ref={top} key={open ?? ""}>
      {open !== undefined && open !== NEW ? (
        <Viewer
          {...links}
          id={open}
          onOpen={onOpen}
          onBack={() => {
            refresh();
            onOpen();
          }}
        />
      ) : (
        <>
          {problem === undefined ? null : <Problem>{problem}</Problem>}
          {failed === undefined ? null : <Problem onRetry={refresh}>{artifacts === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
          {artifacts === undefined ? failed === undefined ? <Loading /> : null : <ListView artifacts={artifacts} asking={open === NEW} onOpen={onOpen} onChanged={refresh} onSample={(action) => void sample(action)} />}
        </>
      )}
    </div>
  );
}
