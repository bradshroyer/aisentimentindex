import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { ARCHIVE_REVALIDATE_SECONDS, archivePaths, isRecent, isRecentMonth } from "../lib/refresh";

const pages = (touched: string[], today: string) =>
  archivePaths(touched, today).filter((p) => !p.endsWith("-image"));

describe("archivePaths", () => {
  it("refreshes only the newest days and months when nothing old was touched", () => {
    expect(pages(["2026-12-22"], "2026-12-22")).toEqual([
      "/day/2026-12-19",
      "/day/2026-12-20",
      "/day/2026-12-21",
      "/day/2026-12-22",
      "/day/2026-12-23",
      "/monthly/2026-11",
      "/monthly/2026-12",
    ]);
  });

  it("adds a late story's day, its neighbours, its month and the month after", () => {
    const got = pages(["2026-08-31"], "2026-12-22");
    for (const p of ["/day/2026-08-30", "/day/2026-08-31", "/day/2026-09-01", "/monthly/2026-08", "/monthly/2026-09"]) {
      expect(got).toContain(p);
    }
    expect(got).not.toContain("/day/2026-09-02");
    expect(got).not.toContain("/monthly/2026-10");
  });

  it("crosses a year boundary", () => {
    const got = pages([], "2027-01-01");
    expect(got).toContain("/day/2026-12-31");
    expect(got).toContain("/monthly/2026-12");
    expect(got).toContain("/monthly/2027-01");
    expect(got).not.toContain("/monthly/2027-02");
  });

  it("ignores a feed's far-future date, and covers the share cards", () => {
    expect(pages(["2031-01-01"], "2026-12-22")).toEqual(pages([], "2026-12-22"));
    expect(archivePaths([], "2026-12-22")).toContain("/day/2026-12-22/opengraph-image");
  });
});

describe("isRecent", () => {
  it("covers the last 14 days, today and pages that don't exist yet", () => {
    expect(isRecent("2026-12-08", "2026-12-22")).toBe(true);
    expect(isRecent("2026-12-07", "2026-12-22")).toBe(false);
    expect(isRecent("2026-12-25", "2026-12-22")).toBe(true);
    expect(isRecentMonth("2026-12", "2027-01-10")).toBe(true);
    expect(isRecentMonth("2026-11", "2026-12-22")).toBe(false);
  });
});

it("the archive pages declare ARCHIVE_REVALIDATE_SECONDS", () => {
  for (const page of ["app/day/[date]/page.tsx", "app/monthly/[month]/page.tsx"]) {
    expect(readFileSync(page, "utf8")).toContain(`export const revalidate = ${ARCHIVE_REVALIDATE_SECONDS};`);
  }
});
