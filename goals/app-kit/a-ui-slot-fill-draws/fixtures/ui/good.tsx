/**
 * A fill that reads the page: a React hook, and the user the page's
 * `FlowProvider` names, through `@flow-state-dev/react`. It works only on the
 * page's one React and one copy of that package. It also imports `clsx`, which
 * isn't a host library, so the fill carries its own copy, and its own
 * stylesheet, which the page loads with it.
 */
import { useState } from "react";
import { useFlowContext } from "@flow-state-dev/react";
import clsx from "clsx";
import "./good.css";

export default function Good({ hidden = false }: { hidden?: boolean }) {
  const [count] = useState(2);
  const { userId } = useFlowContext();
  return (
    <section>
      <p className="good-fill-styled">good fill drawn, {count} times over</p>
      <p>page user: {userId}</p>
      <p>{clsx("library", hidden && "left-out", { bundled: true })}</p>
    </section>
  );
}
