import { createBlockSpec } from "@blocknote/core";
import { LIVE, type LiveType } from "@/lib/live-blocks";

// How live blocks get into the editor. It only makes an empty place for each one, and React fills
// those in through `LiveBlocks`. BlockNote's own React package isn't needed for that.

export type Place = { id: string; type: LiveType; props: Record<string, unknown>; at: HTMLElement };

/** The live blocks an editor shows now, and where. */
class Places {
  private places = new Map<string, Place>();
  private elements = new Map<string, HTMLElement>();
  private listeners = new Set<() => void>();
  private list: Place[] = [];

  set(place: Omit<Place, "at">): HTMLElement {
    // The same element for as long as the editor is open. Moving a block takes it out and puts it
    // back at once, so what is open in it stays open.
    const at = this.elements.get(place.id) ?? document.createElement("div");
    this.elements.set(place.id, at);
    this.places.set(place.id, { ...place, at });
    this.announce();
    return at;
  }
  /** Unless it has already been drawn somewhere else. */
  remove(id: string, from: HTMLElement) {
    if (this.places.get(id)?.at.parentElement !== from) return;
    this.places.delete(id);
    this.announce();
  }
  private announce() {
    this.list = [...this.places.values()];
    this.listeners.forEach((listener) => listener());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  all = () => this.list;
}

const byEditor = new WeakMap<object, Places>();
export function placesIn(editor: object): Places {
  if (!byEditor.has(editor)) byEditor.set(editor, new Places());
  return byEditor.get(editor)!;
}

const spec = <Type extends LiveType>(type: Type) =>
  createBlockSpec(
    { type, propSchema: LIVE[type], content: "none" },
    {
      // Without this, the editor would take over clicks and keys meant for what is inside.
      meta: { selectable: false },
      render(block, editor) {
        const dom = document.createElement("div");
        dom.className = "live-block";
        if (this.renderType !== "nodeView") return { dom }; // Only being copied.
        dom.contentEditable = "false";
        const places = placesIn(editor);
        const { id } = block;
        dom.append(places.set({ id, type, props: block.props }));
        return {
          dom,
          // Otherwise a changed setting would build it again, and the setting would lose focus.
          update(node: { type: { name: string }; attrs: Record<string, unknown> }) {
            if (node.type.name !== type) return false;
            places.set({ id, type, props: node.attrs });
            return true;
          },
          destroy: () => places.remove(id, dom),
        };
      },
    },
  )();

export const liveSpecs = {
  taskList: spec("taskList"),
  calendar: spec("calendar"),
  linkedItems: spec("linkedItems"),
  subDashboards: spec("subDashboards"),
};
