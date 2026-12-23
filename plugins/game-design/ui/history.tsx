/** Every version of a game in one list: what each changed, and how it played. */
import { changesSince, type Game, tallyOf, tallyWords, type Version } from "./rules";

export function History({ game, open, onOpen, onCompare }: { game: Game; open: Version; onOpen: (id: string) => void; onCompare: (id: string) => void }) {
  return (
    <div className="gd-history">
      <table>
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">What changed</th>
            <th scope="col">How it played</th>
            <th scope="col">Notes</th>
            <th scope="col">
              <span className="gd-hidden">Compare</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {[...game.versions].reverse().map((one) => {
            const from = game.versions.find((other) => other.id === one.from);
            const notes = game.notes.filter((note) => note.version === one.id).length;
            return (
              <tr key={one.id} data-open={one.id === open.id || undefined}>
                <th scope="row">
                  <button type="button" className="gd-link" onClick={() => onOpen(one.id)}>
                    {one.number}. {one.state === "building" ? "Being built" : one.state === "failed" ? "Didn’t work" : one.title}
                  </button>
                  {from === undefined || from.number === one.number - 1 ? null : <small>from version {from.number}</small>}
                </th>
                <td>
                  {one.why === "" ? null : <small>{one.why}</small>}
                  {one.ask === "" ? null : <span>“{one.ask}”</span>}
                  {from === undefined || one.state !== "ready" ? null : <small>{changesSince(from, one)}</small>}
                </td>
                <td className="gd-num">{one.state === "ready" ? tallyWords(tallyOf(game, one.id)) : ""}</td>
                <td className="gd-num">{notes === 0 ? "" : notes}</td>
                <td>
                  {one.state !== "ready" || open.state !== "ready" || one.id === open.id ? null : (
                    <button type="button" className="gd-link" aria-label={`Compare version ${one.number} with version ${open.number}`} onClick={() => onCompare(one.id)}>
                      Compare with {open.number}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
