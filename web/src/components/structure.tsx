"use client";

import { useEffect, useRef, useState } from "react";

/** A 2D structure drawn from SMILES in the browser (smiles-drawer, MIT). */
export function Structure({ smiles, name }: { smiles: string; name: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    import("smiles-drawer").then(({ default: SmilesDrawer }) => {
      if (cancelled || !ref.current) return;
      const drawer = new SmilesDrawer.SvgDrawer({ width: 320, height: 220, bondThickness: 1.2, fontSizeLarge: 7, fontSizeSmall: 5 });
      SmilesDrawer.parse(
        smiles,
        (tree) => {
          if (!cancelled && ref.current) drawer.draw(tree, ref.current, "light");
        },
        () => setFailed(true),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [smiles]);
  if (failed) return null;
  return (
    <figure className="rounded-xl border border-line bg-white p-3">
      <svg ref={ref} role="img" aria-label={`Structure of ${name}`} className="h-[220px] w-full max-w-[320px]" />
      <figcaption className="mt-1 text-xs text-faint">Structure drawn from SMILES</figcaption>
    </figure>
  );
}
