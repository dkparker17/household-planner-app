import { SignedOutError } from "@/lib/task-client";
import { Button } from "./button";

export function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">{title}</h1>
      <div className="mt-6">{children}</div>
    </>
  );
}

/** Said above what couldn't be refreshed, because it may be old. `nothing` when there is nothing to show at all. It keeps trying either way. */
export function LoadProblem({ error, what = "list", nothing = false }: { error: Error; what?: string; nothing?: boolean }) {
  return (
    <p role="alert" className="mb-section rounded-panel bg-danger-soft p-panel text-sm text-danger">
      {error instanceof SignedOutError ? (
        <>
          You’ve been signed out. <a href="/sign-in" className="font-semibold underline">Sign in</a>
        </>
      ) : (
        `Can’t reach the planner. ${nothing ? "Still trying." : `This ${what} may be out of date.`}`
      )}
    </p>
  );
}

export function EmptyState({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="panel grid justify-items-center gap-4 border-dashed px-5 py-10 text-center">
      <p className="text-muted text-pretty">{children}</p>
      {action}
    </div>
  );
}

/** In place of a note or dashboard that can't be shown. Trying again only helps if the connection was the problem. */
export function PageProblem({ children, onRetry, retrying }: { children: React.ReactNode; onRetry?: () => void; retrying?: boolean }) {
  return (
    <div className="panel grid justify-items-start gap-4 p-panel">
      <p role="alert">{children}</p>
      {onRetry && (
        <Button busy={retrying} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
