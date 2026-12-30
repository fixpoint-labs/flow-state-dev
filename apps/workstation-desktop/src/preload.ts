/**
 * The preload every window loads. On the app's own pages (`file:`) it sets the shell API they call
 * main with. On the Workstation page it sets the one receive-only bridge (`APP_DESKTOP_BRIDGE`): a
 * pack opened or dropped on the app, as its file name and bytes, held until the page listens, since
 * a pack can arrive before the page has drawn. Nothing else of Electron reaches either.
 */
import { contextBridge, ipcRenderer } from "electron";
import { APP_DESKTOP_BRIDGE, type DesktopBridge } from "@flow-state-dev/app/react";
import { PAGE_PACK, SHELL, SHELL_GLOBAL, type ShellState } from "./shell.ts";

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld(SHELL_GLOBAL, {
    current: (): Promise<ShellState> => ipcRenderer.invoke(SHELL.current),
    onState: (listener: (state: ShellState) => void) => void ipcRenderer.on(SHELL.state, (_event, state: ShellState) => listener(state)),
    chooseFolder: () => ipcRenderer.invoke(SHELL.chooseFolder),
    useFolder: () => ipcRenderer.invoke(SHELL.useFolder),
    answerTrust: (yes: boolean) => ipcRenderer.invoke(SHELL.answerTrust, yes),
    startAgain: () => ipcRenderer.invoke(SHELL.startAgain),
    showLogs: () => ipcRenderer.invoke(SHELL.showLogs),
    openFolder: () => ipcRenderer.invoke(SHELL.openFolder),
  });
}

if (location.protocol !== "file:") {
  const waiting: Array<[string, Uint8Array]> = [];
  const listeners = new Set<(name: string, bytes: Uint8Array) => void>();
  ipcRenderer.on(PAGE_PACK, (_event, name: string, bytes: Uint8Array) => {
    if (listeners.size === 0) waiting.push([name, bytes]);
    else for (const listener of listeners) listener(name, bytes);
  });
  const bridge: DesktopBridge = {
    onPack: (listener) => {
      listeners.add(listener);
      for (const [name, bytes] of waiting.splice(0)) listener(name, bytes);
      return () => void listeners.delete(listener);
    },
  };
  contextBridge.exposeInMainWorld(APP_DESKTOP_BRIDGE, bridge);
}
