import { NextResponse, type NextRequest } from "next/server";
import { GAP_ORDER } from "@/lib/domain";
import { EXPORTS } from "@/lib/export";

const json = (description: string) => ({ description, content: { "application/json": { schema: { type: "object" } } } });
const notFound = { description: "Not found" };
const idParam = (name: string, example: string) => ({ name, in: "path", required: true, schema: { type: "string" }, example });

export function GET(req: NextRequest) {
  const spec = {
    openapi: "3.1.0",
    info: {
      title: "Pathways API",
      version: "1",
      description:
        "Free, read-only API for the open map of human metabolism. No key needed. Data is CC BY 4.0: please credit Human-GEM and Pathways.",
      license: { name: "CC BY 4.0 (data)", url: "https://creativecommons.org/licenses/by/4.0/" },
    },
    servers: [{ url: req.nextUrl.origin }],
    paths: {
      "/api/search": {
        get: {
          summary: "Search pathways, genes, metabolites and reactions",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" }, example: "glucose" },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 25, default: 6 } },
          ],
          responses: { 200: json("Matches grouped by kind") },
        },
      },
      "/api/route": {
        get: {
          summary: "Shortest routes between two molecules, step by step with enzymes (as on /route)",
          parameters: [
            { name: "from", in: "query", required: true, schema: { type: "string" }, example: "glucose" },
            { name: "to", in: "query", required: true, schema: { type: "string" }, example: "L-lactate" },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 5, default: 3 } },
          ],
          responses: { 200: json("Routes, cheapest first, or a problem explaining why there are none"), 404: notFound },
        },
      },
      "/api/pathways": { get: { summary: "All pathways with reaction and gap counts", responses: { 200: json("Pathway list") } } },
      "/api/pathways/{id}": {
        get: {
          summary: "One pathway with every reaction, participant, enzyme gene and gap",
          parameters: [
            idParam("id", "glycolysis-gluconeogenesis"),
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "tsv", "sbml"], default: "json" } },
          ],
          responses: { 200: json("Pathway (or a TSV / SBML file)"), 404: notFound },
        },
      },
      "/api/pathways/{id}/tissue": {
        get: {
          summary: "How strongly each reaction's enzymes are made in a tissue (Human Protein Atlas RNA, nTPM)",
          description:
            "A reaction's level follows its gene rule: the lowest subunit of a complex, the highest of alternative enzymes. Below 1 nTPM, HPA counts a gene as not detected. Without tissue, lists the tissues.",
          parameters: [
            idParam("id", "glycolysis-gluconeogenesis"),
            { name: "tissue", in: "query", schema: { type: "string" }, example: "liver" },
            { name: "vs", in: "query", schema: { type: "string" }, description: "A second tissue to compare with", example: "skeletal muscle" },
          ],
          responses: { 200: json("{levels: {tissue: {reactionId: {ntpm, gene}}}} or {tissues}"), 400: json("Unknown tissue"), 404: notFound },
        },
      },
      "/api/reactions/{id}": {
        get: { summary: "One reaction with enzymes, evidence, identifiers and gaps", parameters: [idParam("id", "MAR04394")], responses: { 200: json("Reaction"), 404: notFound } },
      },
      "/api/molecules/{id}": {
        get: { summary: "One metabolite and the reactions it takes part in", parameters: [idParam("id", "MAM01965")], responses: { 200: json("Metabolite"), 404: notFound } },
      },
      "/api/genes": {
        get: { summary: "Gene lookup by symbol prefix", parameters: [{ name: "q", in: "query", schema: { type: "string" }, example: "HK" }], responses: { 200: json("Genes") } },
      },
      "/api/genes/{id}": {
        get: { summary: "One gene (Ensembl id or symbol) and the reactions it catalyzes", parameters: [idParam("id", "ENSG00000156515")], responses: { 200: json("Gene"), 404: notFound } },
      },
      "/api/contributors/{id}/credit": {
        get: {
          summary: "A contributor's credit record (entity, activity, agent, timestamp, points), as JSON or ?format=csv",
          parameters: [idParam("id", "0000-0002-1825-0097")],
          responses: { 200: json("Credit record"), 404: notFound },
        },
      },
      "/api/gaps": {
        get: {
          summary: "Gaps, filtered like the gaps page",
          description:
            "Comma-separate values to match any of them; different parameters must all match. Without status, every gap except dismissed ones is returned. The response includes counts for every filter value.",
          parameters: [
            { name: "type", in: "query", schema: { type: "string" }, description: `Gap types: ${GAP_ORDER.join(", ")}` },
            { name: "status", in: "query", schema: { type: "string" }, description: "open, review, not_human, fixed, dismissed, or any" },
            { name: "ease", in: "query", schema: { type: "string" }, description: "good, harder" },
            { name: "cands", in: "query", schema: { type: "string" }, description: "Candidate enzymes for orphans: few, many, none" },
            { name: "mol", in: "query", schema: { type: "string" }, description: "Molecule type of the gap's pathway, e.g. lipid" },
            { name: "does", in: "query", schema: { type: "string" }, description: "What the pathway does, e.g. energy, build" },
            { name: "where", in: "query", schema: { type: "string" }, description: "Compartment ids, e.g. c, m" },
            { name: "disease", in: "query", schema: { type: "string" }, description: "yes, no, nogene" },
            { name: "papers", in: "query", schema: { type: "string" }, description: "few (<25), some (25–249), many (250+), nogene" },
            { name: "q", in: "query", schema: { type: "string" }, description: "Name or id contains" },
            { name: "pathway", in: "query", schema: { type: "string" } },
            { name: "tissue", in: "query", schema: { type: "string" }, description: "Only gaps in reactions this tissue runs (HPA RNA ≥ 1 nTPM), e.g. liver" },
            { name: "page", in: "query", schema: { type: "integer", default: 1 } },
            { name: "pageSize", in: "query", schema: { type: "integer", maximum: 200, default: 50 } },
          ],
          responses: { 200: json("{rows, total, page, pageSize, filters}") },
        },
      },
      "/api/predictions": {
        get: {
          summary: "Machine predictions of what might fill a gap (not claims, not evidence)",
          description:
            "Suggestions from Pathways' own methods: nobody has checked them, they close no gap and they must not be cited. Each row carries the method, a score from 0 to 1 and a plain-language reason. The response repeats every method's description, data sources and measured accuracy against known answers.",
          parameters: [
            { name: "method", in: "query", schema: { type: "string" }, description: "Method id, e.g. citation_hint" },
            { name: "type", in: "query", schema: { type: "string" }, description: `Gap types: ${GAP_ORDER.join(", ")}` },
            { name: "suggests", in: "query", schema: { type: "string" }, description: "citation, enzyme, reaction" },
            { name: "page", in: "query", schema: { type: "integer", default: 1 } },
            { name: "pageSize", in: "query", schema: { type: "integer", maximum: 200, default: 50 } },
          ],
          responses: { 200: json("{disclaimer, rows, total, page, pageSize, methods}") },
        },
      },
      "/api/overlay": {
        post: {
          summary: "Map a gene/metabolite list to the network and rank pathways by enrichment",
          description:
            "Hub metabolites (water, ATP, NAD+…) are left out of the test unless excludeHubs is false. Give a background set (everything your assay could detect) to test against it instead of every pathway member. Reaction IDs (Human-GEM MAR, BiGG, Rhea, MetaNetX) are matched too and returned as hits of kind \"reaction\", with reactionPathways listing where they are; they are not part of the enrichment test.",
          parameters: [{ name: "excludeHubs", in: "query", schema: { type: "boolean", default: true } }],
          requestBody: {
            content: {
              "text/plain": { schema: { type: "string" }, example: "HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1" },
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, value: { type: "number" } } } },
                    background: { type: "array", items: { type: "string" } },
                    excludeHubs: { type: "boolean", default: true },
                  },
                },
              },
            },
          },
          responses: { 200: json("{hits, unmatched, merged, suggestions, enrichment, hasValues, test: {universe, tested, background, excludeHubs, hubsLeftOut, dataVersion}}") },
        },
      },
      "/api/export/{file}": {
        get: {
          summary: "Bulk downloads",
          description: Object.entries(EXPORTS)
            .map(([f, d]) => `- ${f}: ${d}`)
            .join("\n"),
          parameters: [{ name: "file", in: "path", required: true, schema: { type: "string", enum: Object.keys(EXPORTS) } }],
          responses: { 200: { description: "File" }, 404: notFound },
        },
      },
    },
  };
  return NextResponse.json(spec, { headers: { "Access-Control-Allow-Origin": "*" } });
}
