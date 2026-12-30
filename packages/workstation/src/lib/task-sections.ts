/**
 * Which of a teammate's task sections are open, kept per teammate in this
 * browser, as `panel-tab` keeps its tab: a section you closed stays closed
 * when you come back. Only what you changed is kept; a section you never
 * touched opens as its default says. A blocked or emptied store only forgets.
 */
import { useCallback, useState } from "react";
import { readRecord, writeEntry } from "./stored";

const KEY = "workstation.taskSections";

/**
 * Teammate `workerId`'s sections: whether section `id` is open (what you
 * last set it to, else `defaults[id]`), and a call that opens or closes it
 * and remembers that.
 */
export function useOpenSections<K extends string>(workerId: string, defaults: Readonly<Record<K, boolean>>): [(id: K) => boolean, (id: K) => void] {
  const [kept, setKept] = useState<Record<string, boolean>>(() => {
    const read = readRecord<Record<string, boolean>>(KEY)[workerId];
    return typeof read === "object" && read !== null ? read : {};
  });
  const isOpen = (id: K) => (typeof kept[id] === "boolean" ? kept[id] : defaults[id]);
  const toggle = useCallback(
    (id: K) => {
      setKept((before) => {
        const next = { ...before, [id]: !(typeof before[id] === "boolean" ? before[id] : defaults[id]) };
        writeEntry(KEY, workerId, next);
        return next;
      });
    },
    [workerId, defaults],
  );
  return [isOpen, toggle];
}
