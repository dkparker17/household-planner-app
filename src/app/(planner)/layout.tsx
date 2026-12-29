import { signOut } from "@/app/actions";
import { Members } from "@/components/members";
import { Nav } from "@/components/nav";
import { EmptyState } from "@/components/screen";
import { getMembers } from "@/server/data";

export default async function PlannerLayout({ children }: LayoutProps<"/">) {
  const members = await getMembers();
  return (
    <div className="lg:grid lg:h-dvh lg:grid-cols-[14rem_minmax(0,1fr)_20rem]">
      <div className="flex flex-col gap-6 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] lg:border-r lg:border-line lg:p-4">
        <p className="hidden px-3 pt-2 font-semibold lg:block">Household Planner</p>
        <Nav />
        <div className="flex items-center justify-between gap-4 lg:mt-auto lg:flex-col lg:items-stretch lg:px-3">
          <Members members={members} />
          <form action={signOut}>
            <button className="min-h-11 cursor-pointer text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
              Sign out
            </button>
          </form>
        </div>
      </div>
      <main className="px-5 pt-6 pb-28 lg:overflow-y-auto lg:px-10 lg:py-8">
        <div className="mx-auto max-w-2xl">{children}</div>
      </main>
      <aside aria-label="Chat" className="hidden border-l border-line bg-surface p-5 lg:block">
        <h2 className="mb-6 font-semibold">Chat</h2>
        <EmptyState>Chat with Claude isn’t ready yet. It will sit here, beside whatever you’re looking at.</EmptyState>
      </aside>
    </div>
  );
}
