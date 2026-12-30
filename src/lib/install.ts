import { useSyncExternalStore } from "react";

/** Chrome, Edge and Android offer this once they think someone may want to install. It works a single time. */
type InstallPrompt = Event & { prompt: () => Promise<unknown> };

declare global {
  interface Window {
    installPrompt?: InstallPrompt | null;
  }
  interface Navigator {
    /** Only in Safari: opened from the Home Screen. */
    standalone?: boolean;
  }
}

/** `prompt`: a button can do it. The others can only be explained. Null: installed already, or this browser can't. */
export type InstallWay = "prompt" | "iphone" | "mac" | null;

type Device = { userAgent: string; touchPoints: number; installed: boolean; canPrompt: boolean };

/** An iPad says it is a Mac, but no Mac has a touchscreen. */
export const isIPhone = ({ userAgent, touchPoints }: Pick<Device, "userAgent" | "touchPoints">) =>
  /iPhone|iPad|iPod/.test(userAgent) || (userAgent.includes("Macintosh") && touchPoints > 1);

export function installWay(device: Device): InstallWay {
  if (device.installed) return null;
  if (device.canPrompt) return "prompt";
  if (isIPhone(device)) return "iphone";
  const isMacSafari = /Macintosh.*Version\/.*Safari\//.test(device.userAgent) && !/Chrome|Chromium|Edg/.test(device.userAgent);
  return isMacSafari ? "mac" : null;
}

const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

/** Opened from its own icon on an iPhone, where links that download a file aren't reliable. */
export const isInstalledOnIPhone = () => isInstalled() && isIPhone({ userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints });

const thisWay = () =>
  installWay({
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    installed: isInstalled(),
    canPrompt: !!window.installPrompt,
  });

function subscribe(onChange: () => void) {
  window.addEventListener("installprompt", onChange);
  return () => window.removeEventListener("installprompt", onChange);
}

export const useInstallWay = (): InstallWay => useSyncExternalStore(subscribe, thisWay, () => null);

/** Opens the browser's own question. The offer is used up whatever the answer. */
export function askToInstall() {
  const offer = window.installPrompt;
  window.installPrompt = null;
  window.dispatchEvent(new Event("installprompt"));
  void offer?.prompt();
}
