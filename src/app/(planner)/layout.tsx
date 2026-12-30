import { ChatPanel, ChatProvider } from "@/components/chat-panel";
import { Members } from "@/components/members";
import { Nav, PageSlide, PinnedDashboards } from "@/components/nav";
import { BoxButton, BoxIcon, OneBox } from "@/components/one-box";
import { PlannerProvider } from "@/components/planner-provider";
import { QuickAdd } from "@/components/quick-add";
import { Contain } from "@/components/reload";
import { SignOut } from "@/components/sign-out";
import { convertOldNotes, getDashboards, getMembers, getTags } from "@/server/data";

export default async function PlannerLayout({ children }: LayoutProps<"/">) {
  const [members, tags, dashboards] = await Promise.all([getMembers(), getTags(), getDashboards(), convertOldNotes()]);
  return (
    <PlannerProvider members={members} tags={tags}>
      <ChatProvider>
        <OneBox>
          {/* On a phone, the Chat tab shows the panel in place of the main column. */}
          <div className="group overflow-x-clip max-lg:has-data-chat-tab:flex max-lg:has-data-chat-tab:h-svh max-lg:has-data-chat-tab:flex-col lg:grid lg:h-svh lg:grid-cols-[var(--spacing-sidebar)_minmax(0,1fr)_var(--spacing-chat)]">
            <div className="flex flex-col gap-6 px-gutter pt-[max(var(--spacing-gutter),env(safe-area-inset-top))] lg:border-r lg:border-line lg:p-4">
              <p className="hidden px-3 pt-2 font-semibold lg:block">Household Planner</p>
              <Nav />
              <PinnedDashboards initialDashboards={dashboards} />
              <div className="flex items-center justify-between gap-4 lg:mt-auto lg:flex-col lg:items-stretch lg:px-3">
                <Members members={members} />
                <div className="flex items-center gap-2">
                  <SignOut />
                  <BoxIcon />
                </div>
              </div>
            </div>
            <main className="max-lg:has-data-chat-tab:hidden px-gutter pt-section pb-40 lg:overflow-x-clip lg:overflow-y-auto lg:px-10 lg:py-8">
              <div className="mx-auto flex max-w-2xl gap-3 lg:mb-section">
                <BoxButton />
                <QuickAdd />
              </div>
              <div className="mx-auto max-w-2xl has-data-wide:max-w-7xl">
                <PageSlide>{children}</PageSlide>
              </div>
            </main>
            <aside
              aria-label="Chat"
              className="hidden min-h-0 flex-1 flex-col max-lg:slide-from-right group-has-data-chat-tab:flex max-lg:pb-[calc(var(--spacing-tabbar)+env(safe-area-inset-bottom))] lg:flex lg:border-l lg:border-line lg:bg-surface"
            >
              <Contain>
                <ChatPanel />
              </Contain>
            </aside>
          </div>
        </OneBox>
      </ChatProvider>
    </PlannerProvider>
  );
}
