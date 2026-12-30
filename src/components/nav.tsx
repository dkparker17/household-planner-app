"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GlidePill } from "./glide-pill";
import { Slide } from "./slide";

const LINKS = [
  { href: "/", label: "Today", icon: "M5 12.5 10 17.5 19 7" },
  { href: "/calendar", label: "Calendar", icon: "M4 9h16M8 3v4M16 3v4M4 6h16v14H4z" },
  { href: "/pages", label: "Pages", icon: "M8 3h11v14H8zM5 7v14h11M11.5 7.5h4M11.5 11h4" },
  { href: "/chat", label: "Chat", icon: "M4 5h16v11H11l-4 4v-4H4z" },
];

/** Notes and dashboards are part of the Pages tab. */
const tabAt = (pathname: string) => {
  const inPages = /^\/(notes|dashboards)(\/|$)/.test(pathname);
  return LINKS.findIndex(({ href }) => href === (inPages ? "/pages" : pathname));
};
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
      <ul className="relative grid grid-cols-4 gap-1 p-1 [--pill:var(--color-accent-soft)] lg:flex lg:flex-col lg:p-0">
        <li role="presentation" className="contents">
          <GlidePill at={String(tab)} />
        </li>
        {LINKS.map(({ href, label, icon }, i) => (
          // On large screens chat is docked beside every view, so it needs no link.
          <li key={href} className={href === "/chat" ? "lg:hidden" : undefined}>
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
