/** Look through the library by hand, for a question nothing was found for. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { Asked } from "./bits";
import { type Item, type Known, searchLibrary, wordingFor } from "./rules";
import { joined } from "./table";

export function Find({ item, answers, busy, onPick }: { item: Item; answers: readonly Known[]; busy: boolean; onPick: (id: string) => void }) {
  const [words, setWords] = useState("");
  // Until the user types, what is closest to the question itself.
  const found = searchLibrary(answers, words.trim() === "" ? item.question : words, 5);
  return (
    <details className="qn-more">
      <summary>Pick one from your library</summary>
      <div className="qn-stack">
        <input className="wsp-field" type="search" aria-label="Search your library" placeholder="Search your library" value={words} onChange={(event) => setWords(event.target.value)} />
        {found.length === 0 ? <p className="qn-quiet">{words.trim() === "" ? "None of its answers shares a word with this question. Search for another." : "No answer has these words."}</p> : null}
        <ul className="qn-plain qn-found">
          {found.map((one) => (
            <li key={one.id}>
              <div>
                <p><Asked one={wordingFor(one, item.question)} /></p>
                <p className="qn-quiet">{joined(one)}</p>
              </div>
              <Button disabled={busy} aria-label={`Use the answer to: ${one.wordings[0]!.says}`} onClick={() => onPick(one.id)}>
                Use
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
