/** Grows a dialog out of what opened it, and shrinks it back. */

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function timing(name: "--motion-base" | "--motion-slow"): KeyframeAnimationOptions {
  const style = getComputedStyle(document.documentElement);
  return {
    duration: parseFloat(style.getPropertyValue(name)) * (style.getPropertyValue(name).endsWith("ms") ? 1 : 1000),
    easing: style.getPropertyValue("--ease-settle") || "ease-out",
  };
}

/** The dialog's first frame: squeezed into the opener, or slightly small if that has gone. */
function start(place: DOMRect, from?: Element | null): Keyframe {
  if (still()) return { opacity: 0 };
  const origin = from?.isConnected ? from.getBoundingClientRect() : undefined;
  const onScreen = origin && origin.width > 0 && origin.bottom > 0 && origin.top < window.innerHeight;
  if (!onScreen) {
    const inset = `${place.width * 0.03}px, ${place.height * 0.03}px`;
    return { opacity: 0, transform: `translate(${inset}) scale(0.94)` };
  }
  const move = `${origin.left - place.left}px, ${origin.top - place.top}px`;
  const size = `${origin.width / place.width}, ${origin.height / place.height}`;
  return { opacity: 0.3, transform: `translate(${move}) scale(${size})` };
}

export function growFrom(dialog: HTMLDialogElement, from?: Element | null) {
  dialog.style.transformOrigin = "0 0";
  dialog.animate([start(dialog.getBoundingClientRect(), from), {}], timing("--motion-slow"));
  // The box comes first and its content second, so text is never seen stretched.
  dialog.firstElementChild?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], timing("--motion-slow"));
}

/** Plays after the real dialog has gone, on a copy that nobody can reach. */
export function shrinkTo(dialog: HTMLDialogElement, place: DOMRect, scrollTop: number, from?: Element | null) {
  const layer = document.createElement("div");
  layer.inert = true;
  layer.className = "fixed inset-0 z-30 pointer-events-none";
  const shade = layer.appendChild(document.createElement("div"));
  shade.className = "absolute inset-0 bg-backdrop";
  const copy = layer.appendChild(dialog.cloneNode(true) as HTMLDialogElement);
  for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
  copy.setAttribute("open", "");
  Object.assign(copy.style, {
    position: "fixed",
    inset: "auto",
    margin: "0",
    left: `${place.left}px`,
    top: `${place.top}px`,
    width: `${place.width}px`,
    height: `${place.height}px`,
    maxWidth: "none",
    maxHeight: "none",
  });
  document.body.append(layer);
  copy.scrollTop = scrollTop;

  const options: KeyframeAnimationOptions = { ...timing("--motion-base"), fill: "forwards" };
  shade.animate([{}, { opacity: 0 }], options);
  copy.firstElementChild?.animate([{}, { opacity: 0, offset: 0.4 }, { opacity: 0 }], options);
  copy.animate([{}, { ...start(place, from), opacity: 0 }], options).finished.finally(() => layer.remove());
}
