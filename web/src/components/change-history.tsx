import Link from "next/link";
import { recentChanges, type ChangeView } from "@/lib/data-status";
import { showValue } from "./conflict-list";
import { Section } from "./ui";

const FIELD: Record<string, string> = {
  ec_codes: "EC numbers",
  rhea_id: "Rhea id",
  gene_rule: "gene rule",
  equation: "equation",
  genes: "enzymes",
  reactions: "reactions",
};

export function changeText(c: ChangeView): string {
  if (c.change !== "changed") return c.change;
  const f = FIELD[c.field ?? ""] ?? c.field ?? "";
  if (c.field === "reactions" || c.field === "genes" || c.field === "equation") {
    const removed = (c.oldValue as string[] | null) ?? [];
    const added = (c.newValue as string[] | null) ?? [];
    return [added.length ? `${f} added: ${added.join(", ")}` : "", removed.length ? `${f} removed: ${removed.join(", ")}` : ""]
      .filter(Boolean)
      .join("; ");
  }
  return `${f}: ${showValue(c.oldValue)} → ${showValue(c.newValue)}`;
}


/** What Human-GEM updates changed on one entity; nothing when it never changed. */
export async function ChangeHistory({ kind, id }: { kind: string; id: string }) {
  const changes = await recentChanges({ entityKind: kind, entityId: id, limit: 50 });
  if (!changes.length) return null;
  return (
    <Section title="Change history" id="history">
      <ol className="space-y-2 text-sm">
        {changes.map((c, i) => (
          <li key={i}>
            {changeText(c)}
            <span className="block text-xs text-faint">
              {c.version ? `Human-GEM ${c.version}, ` : ""}loaded {c.loadedAt.slice(0, 10)}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-faint">
        <Link className="hover:underline" href="/data">
          About data updates
        </Link>
      </p>
    </Section>
  );
}
