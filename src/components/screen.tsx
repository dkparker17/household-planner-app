import { SignedOutError } from "@/lib/task-client";

export function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <div className="mt-6">{children}</div>
    </>
  );
}

/** Said above a list that couldn't be refreshed, because what it shows may be old. */
export function LoadProblem({ error }: { error: Error }) {
  return (
    <p role="alert" className="mb-section rounded-panel bg-danger-soft p-panel text-sm text-danger">
      {error instanceof SignedOutError ? (
        <>
          You’ve been signed out. <a href="/sign-in" className="font-semibold underline">Sign in</a>
        </>
      ) : (
        "Can’t reach the planner. This list may be out of date."
      )}
    </p>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-panel border border-dashed border-line px-5 py-10 text-center text-muted text-pretty">
      {children}
    </p>
  );
}
