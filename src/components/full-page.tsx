/** One panel in the middle of the screen, for pages without the menu. Knows nothing about who is looking. */
export function FullPage({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center px-gutter py-12">
      <div className="panel grid gap-6 p-8">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-balance">{title}</h1>
          <p className="mt-2 text-muted text-pretty">{text}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

/** What the one button on such a page looks like. */
export const FULL_PAGE_ACTION =
  "grid min-h-target w-full cursor-pointer place-items-center rounded-pill bg-action px-4 font-medium text-on-action hover:opacity-90";
