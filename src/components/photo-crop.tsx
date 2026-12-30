"use client";

import { useId, useRef, useState } from "react";
import { type Crop, MAX_ZOOM, moveCrop, wholeCrop, zoomCrop, zoomOf } from "@/lib/crop";

export type Cropped = { image: HTMLImageElement; crop: Crop };
type Point = { x: number; y: number };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

type Props = {
  src: string;
  onChange: (cropped: Cropped) => void;
  onUnreadable: () => void;
};

/** Drag or use the arrow keys to move, and the slider or two fingers to zoom. */
export function PhotoCrop({ src, onChange, onUnreadable }: Props) {
  const [cropped, setCropped] = useState<Cropped>();
  /** Two fingers can move before the screen is drawn again, and the second has to build on the first. */
  const latest = useRef<Cropped>(undefined);
  const fingers = useRef(new Map<number, Point>());
  const zoomId = useId();
  const image = cropped?.image;
  const picture = { width: image?.naturalWidth ?? 1, height: image?.naturalHeight ?? 1 };

  function update(image: HTMLImageElement, crop: Crop) {
    latest.current = { image, crop };
    setCropped(latest.current);
    onChange(latest.current);
  }

  function move(event: React.PointerEvent<HTMLElement>) {
    const before = fingers.current.get(event.pointerId);
    const from = latest.current;
    if (!before || !from) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    fingers.current.set(event.pointerId, now);

    // With two fingers, each one carries half of the movement.
    const scale = from.crop.size / event.currentTarget.clientWidth / (other ? 2 : 1);
    let crop = moveCrop(from.crop, (before.x - now.x) * scale, (before.y - now.y) * scale, picture);
    if (other) {
      const apart = (finger: Point) => Math.max(Math.hypot(finger.x - other.x, finger.y - other.y), 1);
      crop = zoomCrop(crop, (zoomOf(crop, picture) * apart(now)) / apart(before), picture);
    }
    update(from.image, crop);
  }
  const letGo = (event: React.PointerEvent) => fingers.current.delete(event.pointerId);

  const { x, y, size } = cropped?.crop ?? { x: 0, y: 0, size: 1 };
  return (
    <div className="grid justify-items-center gap-4">
      <div
        role="group"
        tabIndex={0}
        aria-label="Position. Use the arrow keys to move the photo."
        onPointerDown={(event) => {
          if (event.button !== 0 || fingers.current.size === 2) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={move}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onKeyDown={(event) => {
          const arrow = ARROWS[event.key];
          if (!arrow || !cropped) return;
          event.preventDefault();
          // The photo follows the key, so the square goes the other way.
          const step = -size / 20;
          update(cropped.image, moveCrop(cropped.crop, arrow[0] * step, arrow[1] * step, picture));
        }}
        className="relative aspect-square w-full max-w-64 cursor-grab touch-none overflow-hidden rounded-pill bg-soft select-none active:cursor-grabbing"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- A file on this device, which Next.js can't resize. */}
        <img
          src={src}
          alt=""
          draggable={false}
          onLoad={(event) => {
            const image = event.currentTarget;
            // A drawing without a size of its own has nothing to crop.
            if (!image.naturalWidth || !image.naturalHeight) onUnreadable();
            else update(image, wholeCrop({ width: image.naturalWidth, height: image.naturalHeight }));
          }}
          onError={onUnreadable}
          className={`absolute max-w-none bg-white ${cropped ? "" : "invisible"}`}
          style={{
            width: `${(picture.width / size) * 100}%`,
            left: `${(-x / size) * 100}%`,
            top: `${(-y / size) * 100}%`,
          }}
        />
      </div>
      <div className="flex w-full max-w-64 items-center gap-3">
        <label htmlFor={zoomId} className="text-sm text-muted">
          Zoom
        </label>
        <input
          id={zoomId}
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.05}
          value={cropped ? zoomOf(cropped.crop, picture) : 1}
          disabled={!cropped}
          onChange={(event) => cropped && update(cropped.image, zoomCrop(cropped.crop, Number(event.target.value), picture))}
          className="min-h-target w-full cursor-pointer accent-action"
        />
      </div>
    </div>
  );
}
