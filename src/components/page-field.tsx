"use client";

import dynamic from "next/dynamic";
import { useId, useState } from "react";
import { PAGE_FORMAT, type Block } from "@/lib/page";
import { Contain, ReloadButton } from "./reload";

const PageEditor = dynamic(() => import("./page-editor"), {
  ssr: false,
  // The editor is large, so it only loads once an item is opened.
  loading: () => <div role="status" aria-label="Opening the notes…" className="skeleton h-40" />,
});

type Props = {
  value: Block[];
  onChange: (page: Block[]) => void;
  /** The format it was saved in, and the text it was converted from, if any. */
  item: { pageFormat: number; original: string };
  label?: string;
};

/** An item's page, called its notes unless it is a note. Nothing is saved until the form is. */
export function PageField({ value, onChange, item, label = "Notes" }: Props) {
  const labelId = useId();
  // The editor keeps its own copy, so it starts again only when the page is replaced from outside.
  const [editor, setEditor] = useState({ key: 0, start: value, latest: value });
  if (value !== editor.latest) setEditor({ key: editor.key + 1, start: value, latest: value });

  return (
    <div role="group" aria-labelledby={labelId} className="min-w-0">
      <p id={labelId} className="mb-1 text-sm text-muted">
        {label}
      </p>
      {item.pageFormat > PAGE_FORMAT ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-soft p-panel text-sm">
          <p>The planner has been updated. Reload to see this.</p>
          <ReloadButton />
        </div>
      ) : (
        <Contain>
          <PageEditor
            key={editor.key}
            label={label}
            start={editor.start}
            onChange={(page) => {
              setEditor((current) => ({ ...current, latest: page }));
              onChange(page);
            }}
          />
        </Contain>
      )}
      {item.original !== "" && (
        <details className="mt-2 text-sm">
          <summary className="flex min-h-target w-fit cursor-pointer items-center text-muted underline underline-offset-4 hover:text-ink">
            Show original
          </summary>
          <p className="mb-2 text-muted">These notes as they were typed before the new editor. This copy never changes.</p>
          <pre className="max-h-80 overflow-y-auto rounded-control border border-line bg-canvas p-3 font-sans whitespace-pre-wrap wrap-anywhere">
            {item.original}
          </pre>
        </details>
      )}
    </div>
  );
}
