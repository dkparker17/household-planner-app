"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Today", icon: "M5 12.5 10 17.5 19 7" },
  { href: "/calendar", label: "Calendar", icon: "M4 9h16M8 3v4M16 3v4M4 6h16v14H4z" },
  { href: "/notes", label: "Notes", icon: "M6 3h12v18H6zM9.5 8h5M9.5 12h5M9.5 16h3" },
  { href: "/chat", label: "Chat", icon: "M4 5h16v11H11l-4 4v-4H4z" },
];

/** Bottom tabs on a phone, side navigation from the lg breakpoint up. */
export function Nav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:static lg:border-0 lg:bg-transparent lg:pb-0"
    >
      <ul className="grid grid-cols-4 lg:flex lg:flex-col lg:gap-1">
        {LINKS.map(({ href, label, icon }) => (
          // On large screens chat is docked beside every view, so it needs no link.
          <li key={href} className={href === "/chat" ? "lg:hidden" : undefined}>
            <Link
              href={href}
              aria-current={pathname === href ? "page" : undefined}
              className="flex min-h-tabbar flex-col items-center justify-center gap-1 text-xs text-muted aria-[current=page]:font-semibold aria-[current=page]:text-accent lg:min-h-10 lg:flex-row lg:justify-start lg:gap-3 lg:rounded-control lg:px-3 lg:text-sm lg:hover:bg-accent-soft lg:aria-[current=page]:bg-accent-soft"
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
