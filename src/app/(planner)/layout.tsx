import { Appearance } from "@/components/appearance";
import { ChatPanel, ChatProvider } from "@/components/chat-panel";
import { DemoBar } from "@/components/demo-bar";
import { NoConnectionPage } from "@/components/install";
import { Members } from "@/components/members";
import { Nav, PageSlide, PinnedDashboards } from "@/components/nav";
import { BoxButton, BoxIcon, OneBox } from "@/components/one-box";
import { PlannerProvider } from "@/components/planner-provider";
import { QuickAdd } from "@/components/quick-add";
import { Contain } from "@/components/reload";
import { SignOut } from "@/components/sign-out";
import { convertOldNotes, getAppearance, getDashboards, getMembers, getTags, isDemo } from "@/server/data";

export default async function PlannerLayout({ children }: LayoutProps<"/">) {
  const [members, tags, dashboards, appearance] = await Promise.all([getMembers(), getTags(), getDashboards(), getAppearance(), convertOldNotes()]);
  const demo = isDemo();
  return (
    <PlannerProvider members={members} tags={tags} demo={demo}>
      <NoConnectionPage />
      <ChatProvider>
        <OneBox>
          {/* On a phone, the Chat tab shows the panel in place of the main column. */}
          <div className="group on-room overflow-x-clip max-lg:has-data-chat-tab:flex max-lg:has-data-chat-tab:h-svh max-lg:has-data-chat-tab:flex-col lg:grid lg:h-svh lg:grid-cols-[auto_minmax(0,1fr)_auto]">
            <div className="flex flex-col gap-3 px-gutter pt-[max(var(--spacing-panel),env(safe-area-inset-top))] lg:panel lg:my-5 lg:ml-5 lg:w-rail lg:items-center lg:px-0 lg:py-3">
              <Nav />
              <PinnedDashboards initialDashboards={dashboards} />
              <div className="flex items-center justify-between gap-4 lg:mt-auto lg:flex-col lg:gap-1">
                <Members members={members} />
                <div className="flex items-center gap-3 lg:flex-col lg:gap-1">
                  <Appearance saved={appearance} />
                  <SignOut />
                  <BoxIcon />
                </div>
              </div>
            </div>
            <main className="max-lg:has-data-chat-tab:hidden px-gutter pt-section pb-40 lg:overflow-x-clip lg:overflow-y-auto lg:px-8 lg:pt-5 lg:pb-8">
              {demo && <DemoBar />}
              <div className="mx-auto flex max-w-2xl gap-3 lg:mb-section">
                <BoxButton />
                <QuickAdd />
              </div>
              <div className="mx-auto max-w-2xl has-data-roomy:max-w-5xl has-data-wide:max-w-7xl">
                <PageSlide>{children}</PageSlide>
              </div>
            </main>
            <aside
              aria-label="Chat"
              className="panel hidden min-h-0 flex-1 flex-col overflow-hidden max-lg:slide-from-right max-lg:mx-3 max-lg:mt-3 max-lg:mb-[calc(var(--spacing-tabs)+0.5rem)] group-has-data-chat-tab:flex lg:my-5 lg:mr-5 lg:flex lg:w-chat"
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
