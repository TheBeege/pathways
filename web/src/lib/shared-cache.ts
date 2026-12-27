/**
 * Database rows kept in Next's data cache, which every server instance of a deployment shares, so
 * a freshly started one doesn't download them again. Entries are limited to 2 MB, and Vercel
 * meters what goes in and out, so the rows are stored compressed.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { unstable_cache } from "next/cache";
import type { Row } from "./db";

const DAY = 24 * 60 * 60;

export function pack(rows: Row[]): string {
  // Dates would come back as strings, so mark them. (By the time a replacer sees a value it has
  // been through toJSON; `this` still holds the original.)
  const json = JSON.stringify(rows, function (this: Row, key, value) {
    const original = this[key];
    return original instanceof Date ? { $date: original.getTime() } : value;
  });
  return gzipSync(json).toString("base64");
}

export function unpack(packed: string): Row[] {
  return JSON.parse(gunzipSync(Buffer.from(packed, "base64")).toString(), (_, value) =>
    typeof value?.$date === "number" ? new Date(value.$date) : value,
  );
}

/** The rows under `key` from the shared cache, or from `load`, which then fills it. */
export async function sharedRows(key: string[], load: () => Promise<Row[]>): Promise<Row[]> {
  try {
    return unpack(await unstable_cache(async () => pack(await load()), ["rows-v1", ...key], { revalidate: DAY })());
  } catch (err) {
    // Outside a Next server (scripts, tests) there is no shared cache.
    if (err instanceof Error && /incrementalCache|static generation store/i.test(err.message)) return load();
    throw err;
  }
}
