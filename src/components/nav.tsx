"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { DashboardSummary } from "@/server/data";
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

/** Bottom tabs on a phone, side navigation from the lg breakpoint up. */
export function Nav() {
  const tab = tabAt(usePathname());
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:static lg:border-0 lg:bg-transparent lg:pb-0"
    >
      <ul className="relative flex gap-1 p-1 [--pill:var(--color-accent-soft)] lg:flex-col lg:p-0">
        <li role="presentation" className="contents">
          <GlidePill at={String(tab)} />
        </li>
        {LINKS.map(({ href, label, icon }, i) => (
          // Wider names get more room, because equal shares are too narrow for five on a small phone.
          // On large screens chat is docked beside every view, so it needs no link.
          <li key={href} className={`flex-auto ${href === "/chat" ? "lg:hidden" : ""}`}>
            <Link
              href={href}
              aria-current={i === tab ? "page" : undefined}
              data-active={i === tab || undefined}
              className="glide-option flex min-h-[calc(var(--spacing-tabbar)-var(--spacing)*2)] flex-col items-center justify-center gap-0.5 rounded-control text-xs font-medium text-muted aria-[current=page]:font-semibold aria-[current=page]:text-accent lg:min-h-10 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-sm lg:hover:text-ink"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-5 fill-none stroke-current stroke-[1.75] [stroke-linecap:round] [stroke-linejoin:round]"
              >
                <path d={icon} />
              </svg>
              {label}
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
    <nav aria-labelledby="pinned" className="hidden min-h-0 flex-col lg:flex">
      <h2 id="pinned" className="px-3 pb-1 text-xs font-semibold text-muted">
        Pinned
      </h2>
      <ul className="grid min-h-0 gap-1 overflow-y-auto">
        {pinned.map(({ id, title, icon }) => (
          <li key={id} className="min-w-0">
            <Link
              href={`/dashboards/${id}`}
              title={title}
              aria-current={pathname === `/dashboards/${id}` ? "page" : undefined}
              className="flex min-h-10 items-center gap-3 rounded-control px-3 text-sm font-medium text-muted hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-accent"
            >
              <Icon name={icon} className="size-5 shrink-0" />
              <span className="truncate">{title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
