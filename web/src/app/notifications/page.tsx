import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { listNotifications, listWatches } from "@/lib/notify";
import { markReadAction } from "@/app/actions";
import { Container, Section } from "@/components/ui";

export const metadata: Metadata = { title: "Notifications" };

const KIND_HREF: Record<string, string> = {
  pathway: "/pathways/",
  reaction: "/reactions/",
  molecule: "/molecules/",
  gene: "/genes/",
};

export default async function NotificationsPage() {
  const user = await getUser();
  if (!user) redirect("/signin?next=/notifications");
  const [items, watches] = await Promise.all([listNotifications(user.id), listWatches(user.id)]);
  const unread = items.filter((n) => !n.read).length;

  return (
    <Container className="max-w-3xl py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Notifications</h1>
        {unread > 0 && (
          <form action={markReadAction}>
            <button className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface">Mark all as read</button>
          </form>
        )}
      </div>
      <p className="mt-2 text-muted">
        Votes and decisions on your contributions, and new contributions on things you follow.
      </p>
      <div className="mt-6">
        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
            Nothing yet. Follow a pathway, reaction or gene to hear about new contributions.
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {items.map((n) => (
              <li key={n.id} className={`flex gap-3 px-4 py-3 text-sm ${n.read ? "" : "bg-accent/5"}`}>
                <span
                  aria-hidden
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-accent"}`}
                />
                <div className="min-w-0">
                  {n.url ? (
                    <Link className="hover:underline" href={n.url}>
                      {n.message}
                    </Link>
                  ) : (
                    n.message
                  )}
                  <div className="text-xs text-faint">{new Date(n.created_at).toLocaleString("en-US")}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-10">
        <Section title="Following" count={watches.length}>
          {watches.length === 0 ? (
            <p className="text-sm text-muted">
              Use the Follow button on a pathway, reaction, metabolite or gene page.
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {watches.map((w) => (
                <li key={`${w.target_kind}:${w.target_id}`} className="rounded-lg border border-line px-3 py-2 text-sm">
                  <span className="mr-2 text-xs uppercase tracking-wide text-faint">{w.target_kind}</span>
                  <Link className="link" href={`${KIND_HREF[w.target_kind]}${encodeURIComponent(w.target_id)}`}>
                    {w.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </Container>
  );
}
