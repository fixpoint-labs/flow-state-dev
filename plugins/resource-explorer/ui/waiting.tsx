/** The shared loading bars, for a read that can take a while: after a few seconds it says what it is doing and for how long. */
import { useEffect, useState } from "react";
import { Loading } from "@flow-state-dev/workstation/plugin-ui";

export function Waiting({ label }: { label: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((now) => now + 1), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <Loading label={label} />
      {seconds < 3 ? null : <p className="rx-quiet">{label}… <span aria-hidden="true">{seconds} seconds so far.</span></p>}
    </>
  );
}
