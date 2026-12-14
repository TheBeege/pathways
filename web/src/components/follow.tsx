import { getUser } from "@/lib/auth";
import { isWatching, type WatchKind } from "@/lib/notify";
import { WatchButton } from "./moderation-controls";

/** Follow button for a page. Signed-in users get notified about new contributions there. */
export async function Follow({ kind, id, path }: { kind: WatchKind; id: string; path: string }) {
  const user = await getUser();
  const watching = user ? await isWatching(user.id, kind, id) : false;
  return <WatchButton kind={kind} id={id} watching={watching} signedIn={!!user} next={path} />;
}
