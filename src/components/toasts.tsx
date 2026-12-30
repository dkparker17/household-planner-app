"use client";

import { createContext, use, useCallback, useState } from "react";

const SHOWN_FOR = 10_000;

type Toast = { id: number; message: string; undo?: () => void };
type ShowToast = (message: string, undo?: () => void) => void;

const ToastContext = createContext<ShowToast | null>(null);
let nextId = 0;

/** Short messages with an optional Undo. Each stays for ten seconds. */
export function useToast(): ShowToast {
  const show = use(ToastContext);
  if (!show) throw new Error("useToast needs a ToastProvider.");
  return show;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback<ShowToast>(
    (message, undo) => {
      const id = nextId++;
      setToasts((all) => [...all, { id, message, undo }]);
      setTimeout(() => dismiss(id), SHOWN_FOR);
    },
    [dismiss],
  );

  return (
    <ToastContext value={show}>
      {children}
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--spacing-tabs)+var(--spacing-tabbar)+1.5rem)] z-20 flex flex-col items-center gap-2 px-gutter lg:bottom-gutter"
      >
        {toasts.map(({ id, message, undo }) => (
          <div
            key={id}
            style={{ "--toast-time": `${SHOWN_FOR}ms` } as React.CSSProperties}
            className="toast pointer-events-auto flex min-h-target max-w-md items-center gap-4 rounded-panel border border-toast-line bg-toast pr-2 pl-4 text-sm text-on-toast shadow-raised"
          >
            <span className="line-clamp-2 py-2 wrap-anywhere">{message}</span>
            {undo && (
              <button
                type="button"
                className="min-h-target shrink-0 cursor-pointer rounded-control px-3 font-semibold underline underline-offset-4 focus-visible:outline-on-toast"
                onClick={() => {
                  dismiss(id);
                  undo();
                }}
              >
                Undo
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
