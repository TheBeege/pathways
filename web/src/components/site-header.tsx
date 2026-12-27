import Link from "next/link";
import { getUser } from "@/lib/auth";
import { demoMode, readOnlyCopy } from "@/lib/db";
import { SearchBox } from "./search-box";
import { signOutAction } from "@/app/actions";
import { unreadCount } from "@/lib/notify";
import { BellIcon } from "./moderation-controls";
import { MobileMenu } from "./mobile-menu";
import { TextSize } from "./text-size";

const NAV = [
  { href: "/map", label: "Map" },
  { href: "/pathways", label: "Pathways" },
  { href: "/gaps", label: "Gaps" },
  { href: "/predictions", label: "Predictions" },
  { href: "/overlay", label: "Overlay" },
  { href: "/route", label: "Routes" },
  { href: "/landscape", label: "Funding view" },
  { href: "/review", label: "Review" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/about", label: "About" },
];

export async function SiteHeader() {
  const user = await getUser();
  const readOnly = await readOnlyCopy();
  const unread = user ? await unreadCount(user.id) : 0;
  const bell = (
    <Link
      href="/notifications"
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink"
    >
      <BellIcon className="h-5 w-5" />
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
  return (
    <>
      {demoMode && (
        <div className="bg-ink px-4 py-1.5 text-center text-xs text-white">
          Demo preview: contributions are saved temporarily and reset when the server restarts.
        </div>
      )}
      {readOnly && (
        <div role="status" className="bg-ink px-4 py-1.5 text-center text-xs text-white">
          Our database is unavailable, so you&apos;re seeing a read-only copy that may be out of date. Signing in and
          contributing are paused until it&apos;s back.
        </div>
      )}
      {/* Sticky only on wider screens: on a phone it would take a fifth of the screen. */}
      <header className="z-30 border-b border-line bg-white/95 backdrop-blur md:sticky md:top-0">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="Pathways home">
          <Logo />
          <span className="text-lg">Pathways</span>
        </Link>
        <div className="order-3 w-full md:order-none md:w-auto md:flex-1">
          <SearchBox />
        </div>
        {user && <div className="ml-auto md:hidden">{bell}</div>}
        <MobileMenu className={`group relative md:hidden ${user ? "" : "ml-auto"}`}>
          <summary className="flex h-10 cursor-pointer list-none items-center rounded-md px-3 text-sm font-medium hover:bg-surface [&::-webkit-details-marker]:hidden">
            Menu
          </summary>
          <nav aria-label="Main" className="absolute right-0 z-40 mt-1 flex w-56 flex-col rounded-lg border border-line bg-white p-2 text-sm shadow-lg">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="rounded-md px-3 py-2.5 hover:bg-surface">
                {n.label}
              </Link>
            ))}
            <div className="flex items-center justify-between px-3 py-1 text-muted">
              Text size
              <TextSize />
            </div>
            {user ? (
              <>
                <Link href={`/contributors/${encodeURIComponent(user.id)}`} className="rounded-md px-3 py-2.5 font-medium hover:bg-surface">
                  {user.name}
                </Link>
                <form action={signOutAction}>
                  <button className="w-full rounded-md px-3 py-2.5 text-left text-muted hover:bg-surface">Sign out</button>
                </form>
              </>
            ) : (
              <Link href="/signin" className="mt-1 rounded-md bg-accent px-3 py-2.5 font-medium text-white">
                Sign in
              </Link>
            )}
          </nav>
        </MobileMenu>
        <nav aria-label="Main" className="hidden flex-wrap items-center gap-1 text-sm md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="rounded-md px-2.5 py-2 text-muted hover:bg-surface hover:text-ink">
              {n.label}
            </Link>
          ))}
          <TextSize className="ml-1" />
          {user ? (
            <div className="ml-2 flex items-center gap-1">
              {bell}
              <Link
                href={`/contributors/${encodeURIComponent(user.id)}`}
                className="rounded-md px-2.5 py-2 font-medium hover:bg-surface"
              >
                {user.name}
              </Link>
              <form action={signOutAction}>
                <button className="rounded-md px-2.5 py-2 text-muted hover:bg-surface hover:text-ink">Sign out</button>
              </form>
            </div>
          ) : (
            <Link
              href="/signin"
              className="ml-2 rounded-md bg-accent px-3 py-2 font-medium text-white hover:bg-accent-strong"
            >
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
    </>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="5" cy="6" r="3" fill="#0f766e" />
      <circle cx="20" cy="6" r="3" fill="#0f766e" />
      <circle cx="13" cy="20" r="3" fill="#b45309" />
      <path d="M8 6h9M7 8.5l4.5 9M18.5 8.5L14.5 17.5" stroke="#0f766e" strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </svg>
  );
}
