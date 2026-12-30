"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cutOut } from "@/lib/cut-out";
import { photoClient } from "@/lib/photo-client";
import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { HoldButton } from "./hold-button";
import { PhotoCrop, type Cropped } from "./photo-crop";

export function YourPhoto({ member }: { member: Member }) {
  const [openedFrom, setOpenedFrom] = useState<Element | null>(null);
  return (
    <>
      {/* The button reaches past the picture, so it is easy to press. */}
      <button
        type="button"
        title="Your photo"
        onClick={(event) => setOpenedFrom(event.currentTarget)}
        className="relative cursor-pointer rounded-pill before:absolute before:-inset-2.5"
      >
        <Avatar member={member} />
        <span className="sr-only">{firstName(member)} (you). Your photo</span>
      </button>
      {openedFrom && <PhotoDialog member={member} from={openedFrom} onClose={() => setOpenedFrom(null)} />}
    </>
  );
}

function PhotoDialog({ member, from, onClose }: { member: Member; from: Element; onClose: () => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  /** The address of the chosen file, which never leaves this device. Only the cropped part is sent. */
  const [chosen, setChosen] = useState<string>();
  const [cropped, setCropped] = useState<Cropped>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => () => void (chosen && URL.revokeObjectURL(chosen)), [chosen]);

  function choose(file: File | undefined) {
    if (!file) return;
    setProblem(undefined);
    setCropped(undefined);
    setChosen(URL.createObjectURL(file));
  }

  /** Answers whether it worked. The new picture arrives with the refreshed page. */
  async function run(change: () => Promise<string | undefined>) {
    setBusy(true);
    setProblem(undefined);
    const failed = await change();
    setBusy(false);
    setProblem(failed);
    if (failed) return false;
    router.refresh();
    onClose();
    return true;
  }

  return (
    <Dialog label="Your photo" from={from} onClose={onClose} onClickOutside={chosen ? undefined : onClose}>
      <div className="grid gap-section">
        <h2 className="text-lg font-semibold">{chosen ? "Move and zoom" : "Your photo"}</h2>
        {chosen ? (
          <PhotoCrop
            key={chosen}
            src={chosen}
            onChange={setCropped}
            onUnreadable={() => {
              setChosen(undefined);
              setProblem("This file can’t be opened as a photo. Try a JPEG or PNG.");
            }}
          />
        ) : (
          <div className="flex items-center gap-4">
            <Avatar member={member} size="large" />
            <p className="text-sm text-muted">Only the two of you can see it. Its location and other details are removed.</p>
          </div>
        )}
        {problem && (
          <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = ""; // So the same file can be chosen again.
          }}
        />
        <div className="flex flex-wrap items-center justify-end gap-3">
          {chosen ? (
            <>
              <Button onClick={() => setChosen(undefined)} disabled={busy}>
                Back
              </Button>
              <Button
                look="primary"
                busy={busy}
                disabled={!cropped}
                onClick={() => cropped && run(async () => photoClient.save(await cutOut(cropped.image, cropped.crop)))}
              >
                Save photo
              </Button>
            </>
          ) : (
            <>
              {member.photo && <HoldButton busy={busy} onConfirm={() => run(photoClient.remove)} />}
              <Button onClick={onClose}>Close</Button>
              <Button look="primary" disabled={busy} onClick={() => input.current?.click()}>
                {member.photo ? "Replace" : "Choose a photo"}
              </Button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
