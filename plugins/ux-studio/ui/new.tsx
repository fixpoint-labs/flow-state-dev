/** Starting a brainstorm, at the top of the front page: what should be better, and what to look at. */
import { useEffect, useRef, useState } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { askForSet, type Source, useCoders, useKept, useStudio } from "./api";
import { CoderPicker, NoCoder } from "./coder";
import { Words } from "./long";
import { MOST } from "./rules";
import { Running, SourceBox, useSource } from "./source";

/** `asked`: the user pressed New brainstorm, so the keyboard goes to the box. */
export function New({ asked, openPage }: { asked: boolean } & Pick<WorkstationLinks, "openPage">) {
  const client = useClient();
  const studio = useStudio();
  const { coders, coder, choose } = useCoders();
  const [wish, setWish] = useKept("ux-studio.wish");
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<string>();
  const given = useSource(MOST.screens, setProblem);
  const { source } = given;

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
  const ready = source !== undefined && doing === undefined && coders !== undefined;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!asked) return;
    form.current!.scrollIntoView({ block: "center" });
    form.current!.querySelector("textarea")!.focus({ preventScroll: true });
  }, [asked]);
  return (
    <div className="ux-start">
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void start(source);
        }}
      >
        <label htmlFor="ux-wish">What should be better?</label>
        <SourceBox
          given={given}
          foot={
            <>
              <CoderPicker coders={coders} coder={coder} onChoose={choose} label="Drawn by" />
              <Button look="primary" type="submit" disabled={!ready}>
                {doing ?? (coder === undefined ? "Start" : "Draw ideas")}
              </Button>
            </>
          }
        >
          <Words
            id="ux-wish"
            value={wish}
            placeholder="It takes too long to see who is arriving today. Or leave this empty, and it looks for what to improve."
            onText={setWish}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form!.requestSubmit();
            }}
          />
        </SourceBox>
        {problem === undefined ? null : <Problem>{problem}</Problem>}
        {coders?.length === 0 ? <NoCoder /> : null}
      </form>
      <Running given={given} />
    </div>
  );
}
