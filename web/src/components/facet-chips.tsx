/**
 * One filter row: a label and a row of tick-to-filter chips with counts. On phones the chips
 * scroll sideways in one row; on wider screens they wrap.
 */
export function FacetChips({
  id,
  label,
  help,
  values,
  selected,
  onToggle,
}: {
  id: string;
  label: string;
  help?: string;
  values: { id: string; name: string; count: number }[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div role="group" aria-labelledby={`facet-${id}`} className="flex flex-col gap-2 sm:flex-row sm:items-baseline">
      <span id={`facet-${id}`} className="w-40 shrink-0 text-sm font-medium" title={help}>
        {label}
      </span>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        {values.map((v) => {
          const on = selected.includes(v.id);
          return (
            <label
              key={v.id}
              className={`relative inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap gap-1.5 rounded-full border px-3 py-1 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                on ? "border-accent bg-accent text-white" : "border-line bg-white hover:border-accent"
              } ${!on && v.count === 0 ? "text-faint" : ""}`}
            >
              <input type="checkbox" className="sr-only" checked={on} onChange={() => onToggle(v.id)} />
              {v.name}
              <span className={on ? "text-white" : "text-faint"}>{v.count.toLocaleString("en-US")}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
