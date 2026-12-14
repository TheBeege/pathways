/** Label wrapping for flow-map boxes. Shared by the server layout and the client renderer. */
export const FLOW_CHAR_W = 6.4;
const MAX_LINE = 24;

export function flowLabel(name: string): string[] {
  const words = name.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    if (cur && (cur + " " + word).length > MAX_LINE) {
      lines.push(cur);
      cur = word;
    } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) lines.push(cur);
  if (lines.length > 3) return [...lines.slice(0, 2), `${lines.slice(2).join(" ").slice(0, MAX_LINE - 1)}…`];
  return lines;
}

/** "flat" puts no boxes around pathways and has the fewest crossings. */
export type FlowLayout = "flat" | "class" | "process" | "neighborhood";
export const FLOW_LAYOUTS: { id: FlowLayout; label: string }[] = [
  { id: "flat", label: "Fewest crossings" },
  { id: "class", label: "Boxes by molecule type" },
  { id: "process", label: "Boxes by what it does" },
  { id: "neighborhood", label: "Boxes by neighborhood" },
];
