/** The plugin's fill: a line naming the page's user, styled by its own stylesheet. */
import { useFlowContext } from "@flow-state-dev/react";
import "./pinned.css";

export default function Pinned() {
  const { userId } = useFlowContext();
  return <p className="pinned-styled">pinned for {userId}</p>;
}
