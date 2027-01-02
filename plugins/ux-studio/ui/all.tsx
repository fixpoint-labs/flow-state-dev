/** The front page: starting a brainstorm, and every one there is, newest first. Or those in the archive. */
import { useState } from "react";
import { Button, Loading, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useAsking, useList, useStudio } from "./api";
import { New } from "./new";
import { Picture } from "./pictures";
import { newest, standing } from "./words";

/** `asked`: New brainstorm was pressed. */
export function All({ archived, asked, openPage }: { archived: boolean; asked: boolean } & Pick<WorkstationLinks, "openPage">) {
  const { value, answered, failed, refresh } = useList();
  const asking = useAsking();
  const studio = useStudio();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sample = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      openPage("ux-studio", (await studio("sample")).one!.id);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const move = async (id: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await studio("edit", { id, change: { do: "archive", on: !archived } });
      refresh();
    } catch (error) {
      setProblem(errorText(error));
    }
    setBusy(false);
  };
  // An empty list kept from before may have its first brainstorm by now.
  const known = value !== undefined && (answered || value.brainstorms.length > 0) ? value.brainstorms : undefined;
  const lines = known && newest(known, archived);
  const away = known && newest(known, true).length;
  return (
    <>
      {archived ? null : <New asked={asked} openPage={openPage} />}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your brainstorms didn't load." : "This may be out of date."}</Problem>}
      {lines === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : !archived && lines.length === 0 && away === 0 ? (
        <div className="ux-nothing">
          <p>UX Studio takes a picture of your running app and brings back ideas drawn as finished screens. Pick the ones to build, or ask for a new set.</p>
          <Button look="quiet" disabled={busy} onClick={() => void sample()}>
            Show me a sample
          </Button>
        </div>
      ) : (
        <>
          <header className="ux-head">
            {archived ? (
              <>
                <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio")}>
                  ← All brainstorms
                </Button>
                <h2>Archived</h2>
              </>
            ) : (
              <>
                <h3>Recent</h3>
                {away === 0 ? null : (
                  <Button look="quiet" onClick={() => openPage("ux-studio", "archived")}>
                    Archived ({away})
                  </Button>
                )}
              </>
            )}
          </header>
          {lines.length > 0 ? null : <p className="ux-soft">{archived ? "Nothing is archived." : "All of your brainstorms are archived."}</p>}
          <ul className="ux-cards">
            {lines.map((line) => (
              <li key={line.id}>
                <button type="button" className="ux-card" onClick={() => openPage("ux-studio", line.id)}>
                  <Picture brainstorm={line.id} of={line.screen} alt="" size={line.size} top />
                  <span className="ux-card-words">
                    <strong>{line.title}</strong>
                    <span className="ux-soft">{standing(line)}</span>
                    {asking.has(line.id) ? <span className="ux-new-mark">Needs you</span> : line.unseen ? <span className="ux-new-mark">New ideas</span> : null}
                  </span>
                </button>
                {line.sample ? null : (
                  <Button look="quiet" className="ux-put" disabled={busy} aria-label={`${archived ? "Bring back" : "Archive"}: ${line.title}`} onClick={() => void move(line.id)}>
                    {archived ? "Bring back" : "Archive"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
