/**
 * The preload every window loads. On the Teammates page (served by the local server) it sets the
 * page's desktop bridge (`packages/teammates/src/lib/desktop.ts`): kit files and menu screens, held
 * until the page listens, since a file opened from Finder can arrive before the page has drawn. On
 * the app's own pages (`file:`) it sets the shell API those pages call main with. Nothing else of
 * Electron reaches either.
 */
import { contextBridge, ipcRenderer } from "electron";
import { DESKTOP_GLOBAL, type DesktopBridge } from "../../../packages/teammates/src/lib/desktop.ts";
import { PAGE, SHELL, SHELL_GLOBAL } from "./ipc.ts";

/** A channel's messages, held until a listener comes and then handed to every listener. */
function held<T extends unknown[]>(channel: string) {
  const waiting: T[] = [];
  const listeners = new Set<(...args: T) => void>();
  ipcRenderer.on(channel, (_event, ...args) => {
    if (listeners.size === 0) waiting.push(args as T);
    else for (const listener of listeners) listener(...(args as T));
  });
  return (listener: (...args: T) => void) => {
    listeners.add(listener);
    for (const args of waiting.splice(0)) listener(...args);
    return () => {
      listeners.delete(listener);
    };
  };
}

if (location.protocol === "file:") {
  const onState = held<[unknown]>(SHELL.state);
  contextBridge.exposeInMainWorld(SHELL_GLOBAL, {
    choices: () => ipcRenderer.invoke(SHELL.choices),
    chooseFolder: () => ipcRenderer.invoke(SHELL.chooseFolder),
    apply: (answers: unknown) => ipcRenderer.invoke(SHELL.apply, answers),
    check: () => ipcRenderer.invoke(SHELL.check),
    finish: (harness: string) => ipcRenderer.invoke(SHELL.finish, harness),
    status: () => ipcRenderer.invoke(SHELL.status),
    onState: (listener: (state: unknown) => void) => onState(listener),
    retry: () => ipcRenderer.invoke(SHELL.retry),
    showLogs: () => ipcRenderer.invoke(SHELL.showLogs),
    openFolder: () => ipcRenderer.invoke(SHELL.openFolder),
  });
} else {
  const bridge: DesktopBridge = {
    onKitFile: held<[string, Uint8Array]>(PAGE.kitFile),
    onOpenScreen: held<[string]>(PAGE.openScreen),
  };
  contextBridge.exposeInMainWorld(DESKTOP_GLOBAL, bridge);
}
