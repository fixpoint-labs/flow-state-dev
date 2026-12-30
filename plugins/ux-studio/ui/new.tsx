/** Starting a brainstorm: what to look at, and what should be better. */
import { useState } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { askForSet, type Source, useCoders, useKept, useStudio } from "./api";
import { CoderPicker, NoCoder } from "./coder";
import { MOST } from "./rules";
import { SourcePicker } from "./source";

export function New({ openPage }: Pick<WorkstationLinks, "openPage">) {
  const client = useClient();
  const studio = useStudio();
  const { coders, coder, choose } = useCoders();
  const [wish, setWish] = useKept("ux-studio.wish");
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<string>();

  const start = async (source: Source) => {
    setProblem(undefined);
    setDoing(source.from === "app" ? "Taking a picture of it…" : "Saving the pictures…");
    try {
      const { one } = await studio("start", { wish, source });
      setWish("");
      if (coder !== undefined) {
        setDoing(`Handing it to ${coder.label}…`);
        // What goes wrong here is on the brainstorm's own screen, with a way to try again.
        await askForSet(client, studio, one!.id, { note: "", from: null, coder: coder.id }).catch(() => undefined);
      }
      openPage("ux-studio", one!.id);
    } catch (error) {
      setProblem(errorText(error));
      setDoing(undefined);
    }
  };
  return (
    <div className="ux-new">
      <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio")}>
        ← All brainstorms
      </Button>
      <h2>New brainstorm</h2>
      <SourcePicker most={MOST.screens} onProblem={setProblem}>
        {(source) => (
          <form
            className="ux-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (source !== undefined && doing === undefined) void start(source);
            }}
          >
            <label className="ux-label" htmlFor="ux-wish">
              What should be better? <span className="ux-soft">You can leave this empty.</span>
            </label>
            <textarea id="ux-wish" className="wsp-field" rows={3} maxLength={MOST.wish} value={wish} placeholder="It takes too long to see who is arriving today" onChange={(event) => setWish(event.target.value)} />
            {problem === undefined ? null : <Problem>{problem}</Problem>}
            {coders?.length === 0 ? <NoCoder /> : null}
            <div className="ux-actions">
              <Button look="primary" type="submit" disabled={source === undefined || doing !== undefined || coders === undefined}>
                {doing ?? (coder === undefined ? "Start" : "Draw ideas")}
              </Button>
              <CoderPicker coders={coders} coder={coder} onChoose={choose} label="Drawn by" />
            </div>
            {coder === undefined ? null : <p className="ux-soft">It takes some minutes. You can leave this page, and the tab shows when the ideas are here.</p>}
          </form>
        )}
      </SourcePicker>
    </div>
  );
}
