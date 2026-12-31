/** Starting a brainstorm: what to look at, and what should be better. */
import { useState } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { askForSet, type Start, useCoders, useKept, useStudio } from "./api";
import { CoderPicker, NoCoder } from "./coder";
import { MOST, type Size } from "./rules";
import { SizeTabs, SourcePicker } from "./source";
import { Working } from "./working";

export function New({ openPage }: Pick<WorkstationLinks, "openPage">) {
  const client = useClient();
  const studio = useStudio();
  const { coders, coder, choose } = useCoders();
  const [wish, setWish] = useKept("ux-studio.wish");
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<string>();

  // For a screen that doesn't exist yet, trying is how you find out. One that does is mostly looked at.
  const [fresh, setFresh] = useState(false);
  const [size, setSize] = useState<Size>("desktop");
  const [works, setWorks] = useState(false);
  const about = (next: boolean) => {
    setFresh(next);
    setWorks(next);
    setProblem(undefined);
  };

  const start = async (source: Start) => {
    setProblem(undefined);
    setDoing(source.from === "app" ? "Taking a picture of it…" : source.from === "images" ? "Saving the pictures…" : "Starting…");
    try {
      const { one } = await studio("start", { wish, source });
      setWish("");
      if (coder !== undefined) {
        setDoing(`Handing it to ${coder.label}…`);
        // What goes wrong here is on the brainstorm's own screen, with a way to try again.
        await askForSet(client, studio, one!.id, { note: "", from: null, works, coder: coder.id }).catch(() => undefined);
      }
      openPage("ux-studio", one!.id);
    } catch (error) {
      setProblem(errorText(error));
      setDoing(undefined);
    }
  };
  const form = (source: Start | undefined) => (
    <form
      className="ux-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (source !== undefined && doing === undefined) void start(source);
      }}
    >
      <label className="ux-label" htmlFor="ux-wish">
        {fresh ? "What is it for, and what must it do?" : <>What should be better? <span className="ux-soft">You can leave this empty.</span></>}
      </label>
      <textarea
        id="ux-wish"
        className="wsp-field"
        rows={fresh ? 5 : 3}
        maxLength={MOST.wish}
        value={wish}
        placeholder={fresh ? "Approve expenses once a week. Show what is over the limit at a glance, approve several at once, and give a reason when declining." : "It takes too long to see who is arriving today"}
        onChange={(event) => setWish(event.target.value)}
      />
      <Working on={works} onChange={setWorks} />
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
  );
  return (
    <div className="ux-new">
      <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio")}>
        ← All brainstorms
      </Button>
      <h2>New brainstorm</h2>
      <div className="ux-tabs" role="group" aria-label="What is it about?">
        <button type="button" className="ux-tab" aria-pressed={!fresh} onClick={() => about(false)}>
          A screen you have
        </button>
        <button type="button" className="ux-tab" aria-pressed={fresh} onClick={() => about(true)}>
          A new screen
        </button>
      </div>
      {fresh ? (
        <>
          <div className="ux-line">
            <SizeTabs size={size} onSize={setSize} />
          </div>
          {form(wish.trim() === "" ? undefined : { from: "new", size })}
        </>
      ) : (
        <SourcePicker most={MOST.screens} onProblem={setProblem}>
          {form}
        </SourcePicker>
      )}
    </div>
  );
}
