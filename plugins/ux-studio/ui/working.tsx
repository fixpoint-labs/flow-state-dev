/** Whether the ideas of the next set should work, or only be looked at. */
export const Working = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => (
  <label className="ux-pick" title="Each idea is a page you can press and type in, with made-up data. It takes the coding agent longer, so a set has three.">
    <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
    Ideas I can try
  </label>
);
