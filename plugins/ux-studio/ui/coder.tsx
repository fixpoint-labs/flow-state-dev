/** Which coding agent does the work. */
import type { Coder } from "./api";

export function CoderPicker({ coders, coder, onChoose, label }: { coders: readonly Coder[] | undefined; coder: Coder | undefined; onChoose: (id: string) => void; label: string }) {
  if (coders === undefined || coder === undefined) return null;
  return (
    <label className="ux-coder">
      <span>{label}</span>
      {coders.length === 1 ? (
        <strong>{coder.label}</strong>
      ) : (
        <select className="wsp-field" value={coder.id} onChange={(event) => onChoose(event.target.value)}>
          {coders.map((one) => (
            <option key={one.id} value={one.id}>
              {one.label}
            </option>
          ))}
        </select>
      )}
    </label>
  );
}
export const NoCoder = () => (
  <p className="wsp-note" role="status">
    <span>A coding agent draws the ideas, and none is ready. Sign in to Claude Code, Codex or Cursor on this computer. Settings shows what each one needs.</span>
  </p>
);
