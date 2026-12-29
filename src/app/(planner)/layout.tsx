import { signOut } from "@/app/actions";
import { Members } from "@/components/members";
import { Nav } from "@/components/nav";
import { PlannerProvider } from "@/components/planner-provider";
import { QuickAdd } from "@/components/quick-add";
import { EmptyState } from "@/components/screen";
import { getMembers, getTags } from "@/server/data";

export default async function PlannerLayout({ children }: LayoutProps<"/">) {
  const [members, tags] = await Promise.all([getMembers(), getTags()]);
  return (
    <PlannerProvider members={members} tags={tags}>
      <div className="lg:grid lg:h-dvh lg:grid-cols-[var(--spacing-sidebar)_minmax(0,1fr)_var(--spacing-chat)]">
        <div className="flex flex-col gap-6 px-gutter pt-[max(var(--spacing-gutter),env(safe-area-inset-top))] lg:border-r lg:border-line lg:p-4">
          <p className="hidden px-3 pt-2 font-semibold lg:block">Household Planner</p>
          <Nav />
          <div className="flex items-center justify-between gap-4 lg:mt-auto lg:flex-col lg:items-stretch lg:px-3">
            <Members members={members} />
            <form action={signOut}>
              <button className="min-h-target cursor-pointer text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
                Sign out
              </button>
            </form>
          </div>
        </div>
        <main className="px-gutter pt-section pb-40 lg:overflow-y-auto lg:px-10 lg:py-8">
          <div className="mx-auto max-w-2xl">
            <QuickAdd />
            {children}
          </div>
        </main>
        <aside aria-label="Chat" className="hidden border-l border-line bg-surface p-gutter lg:block">
          <h2 className="mb-6 font-semibold">Chat</h2>
          <EmptyState>Chat with Claude isn’t ready yet. It will sit here, beside whatever you’re looking at.</EmptyState>
        </aside>
      </div>
    </PlannerProvider>
  );
}
