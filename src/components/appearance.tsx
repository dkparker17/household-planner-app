"use client";

import { useRouter } from "next/navigation";
import { startTransition, useLayoutEffect, useOptimistic, useRef, useState } from "react";
import type { Appearance as Look, Brightness, ColorScheme } from "@/lib/appearance";
import { Dialog } from "./dialog";
import { Icon } from "./icon";
import { Switch } from "./switch";

const SCHEMES: Record<ColorScheme, string> = { warm: "Warm", pink: "Pink" };
const BRIGHTNESS: Record<Brightness, string> = { light: "Light", dark: "Dark", device: "Same as device" };

async function save(change: Partial<Look>) {
  const response = await fetch("/api/appearance", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!response.ok) throw new Error("not saved");
}

/** `saved` comes from the server, which has already drawn the page with it. */
export function Appearance({ saved }: { saved: Look }) {
  const router = useRouter();
  const [openedFrom, setOpenedFrom] = useState<Element | null>(null);
  const [failed, setFailed] = useState(false);
  // Shows a choice at once, and falls back to what is saved if saving fails.
  const [look, choose] = useOptimistic(saved, (now, change: Partial<Look>) => ({ ...now, ...change }));
  // One at a time, so the last choice is also the last one saved.
  const saving = useRef(Promise.resolve());

  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.scheme = look.colorScheme;
    dataset.brightness = look.brightness;
  }, [look.colorScheme, look.brightness]);

  function change(to: Partial<Look>) {
    startTransition(async () => {
      choose(to);
      const saved = saving.current.then(() => save(to)).then(
        () => true,
        () => false,
      );
      saving.current = saved.then(() => {});
      const ok = await saved;
      startTransition(() => {
        setFailed(!ok);
        if (ok) router.refresh();
      });
    });
  }

  return (
    <>
      <button
        type="button"
        title="Appearance"
        onClick={(event) => {
          setFailed(false);
          setOpenedFrom(event.currentTarget);
        }}
        className="grid size-target cursor-pointer place-items-center text-muted hover:text-ink lg:size-12"
      >
        <Icon name="appearance" className="size-5" />
        <span className="sr-only">Appearance</span>
      </button>
      {openedFrom && (
        <Dialog label="Appearance" from={openedFrom} onClose={() => setOpenedFrom(null)} onClickOutside={() => setOpenedFrom(null)}>
          <div className="grid gap-section">
            <h2 className="text-lg font-semibold">Appearance</h2>
            <Choice title="Color" note="Saved to your account, for all your devices.">
              <Switch label="Color" options={SCHEMES} value={look.colorScheme} onChange={(colorScheme) => change({ colorScheme })} />
            </Choice>
            <Choice title="Brightness" note="Only for this device.">
              <Switch compact label="Brightness" options={BRIGHTNESS} value={look.brightness} onChange={(brightness) => change({ brightness })} />
            </Choice>
            {failed && (
              <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger">
                That wasn’t saved. Check your connection and try again.
              </p>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}

function Choice({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2">
      <h3 className="font-medium">{title}</h3>
      {children}
      <p className="text-sm text-muted">{note}</p>
    </div>
  );
}
