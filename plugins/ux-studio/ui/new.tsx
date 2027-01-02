/** Starting a brainstorm, at the top of the front page: what should be better, and what to look at. */
import { useEffect, useRef, useState } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { askForSet, type Start, useCoders, useKept, useStudio } from "./api";
import { CoderPicker, NoCoder } from "./coder";
import { Words } from "./long";
import { MOST } from "./rules";
import { Running, SizeTabs, SourceBox, useSource } from "./source";
import { Working } from "./working";

/** `asked`: the user pressed New brainstorm, so the keyboard goes to the box. */
export function New({ asked, openPage }: { asked: boolean } & Pick<WorkstationLinks, "openPage">) {
  const client = useClient();
  const studio = useStudio();
  const { coders, coder, choose } = useCoders();
  const [wish, setWish] = useKept("ux-studio.wish");
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<string>();
  const given = useSource(MOST.screens, setProblem);

  // For a screen that doesn't exist yet, trying is how you find out. One that does is mostly looked at.
  const [fresh, setFresh] = useState(false);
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
  const source: Start | undefined = !fresh ? given.source : wish.trim() === "" ? undefined : { from: "new", size: given.size };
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
        <label htmlFor="ux-wish">{fresh ? "What is it for, and what must it do?" : "What should be better?"}</label>
        <div className="ux-tabs" role="group" aria-label="What is it about?">
          <button type="button" className="ux-tab" aria-pressed={!fresh} onClick={() => about(false)}>
            A screen you have
          </button>
          <button type="button" className="ux-tab" aria-pressed={fresh} onClick={() => about(true)}>
            A new screen
          </button>
        </div>
        <SourceBox
          given={given}
          instead={
            fresh ? (
              <>
                <span>Nothing to look at yet, only your words.</span>
                <SizeTabs size={given.size} onSize={given.setSize} />
              </>
            ) : undefined
          }
          foot={
            <>
              <Working on={works} onChange={setWorks} />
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
            placeholder={fresh ? "Approve expenses once a week. Show what is over the limit at a glance, approve several at once, and give a reason when declining." : "It takes too long to see who is arriving today. Or leave this empty, and it looks for what to improve."}
            onText={setWish}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form!.requestSubmit();
            }}
          />
        </SourceBox>
        {problem === undefined ? null : <Problem>{problem}</Problem>}
        {coders?.length === 0 ? <NoCoder /> : null}
      </form>
      {fresh ? null : <Running given={given} />}
    </div>
  );
}
