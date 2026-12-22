import { timingSafeEqual } from "crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { utcToday } from "@/lib/api";
import { fetchDatesTouchedSince } from "@/lib/data";
import { MCP_CACHE_TAG } from "@/lib/mcp/source";
import { SITE_PATHS, archivePaths } from "@/lib/refresh";

// Called by the ingest workflow right after it writes new data, so pages
// pick it up within a minute instead of waiting out the 6h ISR window (the
// homepage could otherwise show a reading from a previous ingest for up to
// six hours after fresher data landed).
//
// Inert until REVALIDATE_SECRET is set in the Vercel project: without it the
// route refuses every call. Nothing is regenerated eagerly — paths are only
// marked stale and rebuild on their next visit.
//
// By default only what an ingest can change is refreshed (lib/refresh.ts), not
// the ~750 old day and month pages. After anything that rewrites history (a
// rescore, dedupe, reaggregate or retag) call it with ?scope=all, or run the
// "Refresh the whole site" workflow, which does that.

/** Longer than the gap between ingests, so a missed call is made up by the next. */
const TOUCHED_LOOKBACK_MS = 48 * 60 * 60 * 1000;

/** Cached route handlers: refreshed every time, in either scope. */
const ROUTE_HANDLERS = [
  "/api/v1",
  "/api/v1/latest",
  "/api/v1/daily",
  "/api/v1/daily.csv",
  "/api/v1/outlets",
  "/feed.xml",
  "/llms.txt",
  "/sitemap.xml",
];

function authorized(request: Request, secret: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function POST(request: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) {
    return Response.json({ error: "Revalidation is not configured." }, { status: 503 });
  }
  if (!authorized(request, secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const all = new URL(request.url).searchParams.get("scope") === "all";
  let paths: string[] = [];
  if (all) {
    // Every page under the root layout.
    revalidatePath("/", "layout");
  } else {
    let touched: string[] = [];
    try {
      touched = await fetchDatesTouchedSince(new Date(Date.now() - TOUCHED_LOOKBACK_MS).toISOString());
    } catch (err) {
      // The newest days are refreshed regardless, and the next run looks back
      // far enough to pick up any older date this one missed.
      console.error("revalidate: could not read the touched dates", err);
    }
    paths = [...SITE_PATHS, ...archivePaths(touched, utcToday())];
    for (const path of paths) revalidatePath(path);
    revalidatePath("/year/[year]", "page"); // one page per year, all of them running comparisons
  }
  for (const path of ROUTE_HANDLERS) revalidatePath(path);
  // The MCP server's data cache (lib/mcp/source.ts).
  revalidateTag(MCP_CACHE_TAG, "max");

  return Response.json({ revalidated: true, scope: all ? "all" : "ingest", paths, at: new Date().toISOString() });
}
