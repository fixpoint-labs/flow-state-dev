/** Artifacts: the list of everything kept, or one of them. The page and the sheet both draw this. */
import { useCallback, useState } from "react";
import { useAct, useList } from "./api";
import { ListView } from "./list-view";
import { Viewer } from "./viewer";
import type { MainScreenLinks } from "./shared/main-screen";
import { errorText, type Links } from "./shared/page";
import { Loading, Problem } from "./shared/parts";
import "./artifacts.css";

/** What is opened starts at its beginning, wherever the list was scrolled to. */
const toTop = (node: HTMLElement | null) => {
  for (let up = node?.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
};

export function Artifacts({ open, onOpen, page, ...links }: Links & MainScreenLinks & { open?: string; onOpen: (id?: string) => void; page?: boolean }) {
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
      {open !== undefined ? (
        <Viewer
          {...links}
          page={page}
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
          {artifacts === undefined ? failed === undefined ? <Loading /> : null : <ListView artifacts={artifacts} onOpen={onOpen} onChanged={refresh} onSample={(action) => void sample(action)} />}
        </>
      )}
    </div>
  );
}
