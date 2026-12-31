"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { DashboardSummary } from "@/server/data";
import { useDemo } from "@/lib/demo";
import { useDashboards } from "@/lib/use-dashboards";
import { GlidePill } from "./glide-pill";
import { Icon } from "./icon";
import { Slide } from "./slide";

const LINKS = [
  { href: "/", label: "Today", icon: "M5 12.5 10 17.5 19 7" },
  { href: "/calendar", label: "Calendar", icon: "M4 9h16M8 3v4M16 3v4M4 6h16v14H4z" },
  { href: "/notes", label: "Notes", icon: "M6 3h12v18H6zM9.5 8h5M9.5 12h5M9.5 16h3" },
  { href: "/dashboards", label: "Dashboards", icon: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z" },
  { href: "/chat", label: "Chat", icon: "M4 5h16v11H11l-4 4v-4H4z" },
];

/** An open note or dashboard is part of its list's tab. */
const tabAt = (pathname: string) => LINKS.findIndex(({ href }) => href === (pathname.match(/^\/(notes|dashboards)(?=\/)/)?.[0] ?? pathname));
export const tabLabel = (pathname: string) => LINKS[tabAt(pathname)]?.label ?? "";

/** Brings each tab's page in from the side its tab is on. */
export function PageSlide({ children }: { children: React.ReactNode }) {
  return (
    <Slide at={tabAt(usePathname())} fresh>
      {children}
    </Slide>
  );
}

/** The demo has no chat, so on a phone that tab holds only the recent changes. */
const DEMO_LINKS = LINKS.map((link) => (link.href === "/chat" ? { ...link, label: "Activity", icon: "M5 7h14M5 12h14M5 17h9" } : link));

/** Floating tabs on a phone, and a rail of icons from the lg breakpoint up. */
export function Nav() {
  const tab = tabAt(usePathname());
  const links = useDemo() ? DEMO_LINKS : LINKS;
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-3 bottom-[calc(var(--spacing-tabs)-var(--spacing-tabbar)-0.625rem)] z-10 max-lg:panel-raised lg:static"
    >
      <ul className="relative flex gap-1 p-1 [--pill:var(--color-soft)] [--pill-radius:calc(var(--radius-panel)-0.25rem)] lg:flex-col lg:p-0">
        <li role="presentation" className="contents">
          <GlidePill at={String(tab)} />
        </li>
        {links.map(({ href, label, icon }, i) => (
          // Wider names get more room, because equal shares are too narrow for five on a small phone.
          // On large screens chat is docked beside every view, so it needs no link.
          <li key={href} className={`flex-auto ${href === "/chat" ? "lg:hidden" : ""}`}>
            <Link
              href={href}
              aria-current={i === tab ? "page" : undefined}
              data-active={i === tab || undefined}
              className="glide-option flex min-h-[calc(var(--spacing-tabbar)-var(--spacing)*2)] flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted aria-[current=page]:font-semibold aria-[current=page]:text-ink lg:size-12 lg:min-h-0 lg:hover:text-ink"
              title={label}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-5 fill-none stroke-current stroke-[1.75] [stroke-linecap:round] [stroke-linejoin:round]"
              >
                <path d={icon} />
              </svg>
              <span className="lg:sr-only">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** On a computer, the dashboards this person pinned, under the tabs. A phone lists them on the Dashboards tab. */
export function PinnedDashboards({ initialDashboards }: { initialDashboards: DashboardSummary[] }) {
  const pathname = usePathname();
  const { data } = useDashboards(initialDashboards);
  const pinned = (data ?? initialDashboards).filter((dashboard) => dashboard.pinned);
  if (pinned.length === 0) return null;
  return (
    <nav aria-labelledby="pinned" className="hidden min-h-0 flex-col border-t border-line pt-3 lg:flex">
      <h2 id="pinned" className="sr-only">
        Pinned
      </h2>
      <ul className="grid min-h-0 gap-1 overflow-y-auto">
        {pinned.map(({ id, title, icon }) => (
          <li key={id} className="min-w-0">
            <Link
              href={`/dashboards/${id}`}
              title={title}
              aria-current={pathname === `/dashboards/${id}` ? "page" : undefined}
              className="grid size-12 place-items-center rounded-panel text-muted hover:text-ink aria-[current=page]:bg-soft aria-[current=page]:text-ink"
            >
              <Icon name={icon} className="size-5" />
              <span className="sr-only">{title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
