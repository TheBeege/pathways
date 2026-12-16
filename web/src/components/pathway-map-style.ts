import type cytoscape from "cytoscape";
import { FLUX_COLOR, FLUX_NONE_COLOR, FLUX_ZERO_COLOR } from "@/lib/overlay-store";

/** Cytoscape styles for the pathway map: molecules, reactions, gaps, overlays and highlights. */
export const MAP_STYLESHEET: cytoscape.StylesheetJson = [
    {
      selector: "node[kind='molecule']",
      style: {
        shape: "round-rectangle",
        "background-color": "#ffffff",
        "border-width": 1.5,
        "border-color": "data(color)",
        label: "data(label)",
        "font-size": 11,
        "font-family": "Inter, system-ui, sans-serif",
        color: "#0f172a",
        "text-valign": "center",
        "text-halign": "center",
        "text-wrap": "ellipsis",
        "text-max-width": "120px",
        // Hide labels that would be too small to read; zoom in to see them.
        "min-zoomed-font-size": 7,
        width: "data(w)",
        height: 22,
      },
    },
    { selector: "node[minor=1]", style: { color: "#64748b", "border-style": "dotted", "font-size": 10 } },
    // Drawn more than once on this map (a busy metabolite split per reaction, as Escher does).
    { selector: "node[copies>0]", style: { "border-style": "double", "border-width": 3.5 } },
    {
      selector: "node[deadEnd=1]",
      style: { "border-color": "#b45309", "border-width": 2.5, "border-style": "dashed", "background-color": "#fffbeb" },
    },
    {
      selector: "node[kind='reaction']",
      style: {
        shape: "ellipse",
        width: 10,
        height: 10,
        "background-color": "#0f766e",
        label: "data(label)",
        "font-size": 9,
        color: "#115e59",
        "text-valign": "center",
        "text-halign": "right",
        "text-margin-x": 4,
        "text-wrap": "wrap",
        "text-max-width": "260px",
        "min-zoomed-font-size": 7,
        "text-justification": "left",
        "line-height": 1.3,
      },
    },
    {
      selector: "node[kind='reaction'][gap=1]",
      style: { "background-color": "#d97706", "border-width": 1.5, "border-color": "#92400e" },
    },
    {
      selector: "node[kind='reaction'][orphan=1]",
      style: { "background-color": "#fff", "border-width": 2, "border-color": "#b45309", "border-style": "dashed", color: "#92400e", width: 12, height: 12 },
    },
    {
      selector: "edge",
      style: {
        width: 1.4,
        "line-color": "#64748b",
        "target-arrow-color": "#64748b",
        "target-arrow-shape": "triangle",
        "arrow-scale": 0.8,
        "curve-style": "bezier",
      },
    },
    { selector: "edge[reversible=1]", style: { "source-arrow-shape": "triangle", "source-arrow-color": "#64748b" } },
    // Flux overlay (Escher-style): width by |flux|, one arrowhead in the direction the flux runs.
    {
      selector: "edge.flux",
      style: {
        width: "data(fw)",
        "line-color": FLUX_COLOR,
        "target-arrow-color": FLUX_COLOR,
        "source-arrow-color": FLUX_COLOR,
        "arrow-scale": 0.7,
        "z-index": 2,
      },
    },
    { selector: "edge.flux-fwd", style: { "target-arrow-shape": "triangle", "source-arrow-shape": "none" } },
    { selector: "edge.flux-rev", style: { "target-arrow-shape": "none", "source-arrow-shape": "triangle" } },
    {
      selector: "edge.flux-zero",
      style: { width: 1.2, "line-color": FLUX_ZERO_COLOR, "target-arrow-shape": "none", "source-arrow-shape": "none" },
    },
    {
      selector: "edge.flux-none",
      style: {
        width: 1,
        "line-color": FLUX_NONE_COLOR,
        "line-style": "dashed",
        "target-arrow-color": FLUX_NONE_COLOR,
        "source-arrow-color": FLUX_NONE_COLOR,
      },
    },
    { selector: ":selected", style: { "overlay-color": "#0f766e", "overlay-opacity": 0.15, "overlay-padding": 6 } },
    { selector: ".faded", style: { opacity: 0.2 } },
    {
      selector: "node.disease",
      style: { "underlay-color": "#be123c", "underlay-opacity": 0.5, "underlay-padding": 9, "underlay-shape": "ellipse" },
    },
    // Tissue view: reactions colored by how much of their enzyme the tissue makes.
    {
      selector: "node[kind='reaction'][tx]",
      style: { "background-color": "data(tx)", "border-width": 1.5, "border-color": "#334155", "border-style": "solid", width: 16, height: 16 },
    },
    { selector: ".tissue-off", style: { opacity: 0.22 } },
    // Links out to neighbouring pathways.
    {
      selector: "node[kind='exit']",
      style: {
        shape: "round-rectangle",
        "background-color": "#f0fdfa",
        "border-width": 1.5,
        "border-color": "#0f766e",
        label: "data(label)",
        "font-size": 11,
        "font-weight": 600,
        "font-family": "Inter, system-ui, sans-serif",
        color: "#115e59",
        "text-valign": "center",
        "text-halign": "center",
        "text-wrap": "wrap",
        "text-max-width": "170px",
        width: "label",
        height: "label",
        padding: "6px",
        "min-zoomed-font-size": 6,
      },
    },
    {
      selector: "edge[kind='exit']",
      style: { width: 1.2, "line-color": "#0f766e", "line-style": "dashed", "target-arrow-shape": "none", "source-arrow-shape": "none", "curve-style": "straight" },
    },
    // "Find on map" matches; the current one stands out more.
    {
      selector: "node.match",
      style: { "underlay-color": "#facc15", "underlay-opacity": 0.75, "underlay-padding": 7, "underlay-shape": "round-rectangle" },
    },
    {
      selector: "node.match-current",
      style: { "underlay-color": "#2563eb", "underlay-opacity": 0.45, "underlay-padding": 11 },
    },
    {
      selector: "node[kind='molecule'][ov]",
      style: { "background-color": "data(ov)", "border-width": 2 },
    },
    {
      selector: "node[kind='reaction'][ov]",
      style: { "background-color": "data(ov)", "border-width": 1.5, "border-color": "#334155", "border-style": "solid", width: 16, height: 16 },
    },
];
