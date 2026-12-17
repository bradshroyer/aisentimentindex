import { fetchDailyScores, fetchExtremeHeadlines, fetchHeadlines, headlinesSince } from "@/lib/data";
import { Dashboard } from "@/components/Dashboard";
import { SiteHeader } from "@/components/SiteHeader";
import { DataFreshness } from "@/components/DataFreshness";
import { HomeLead, type LeadStory } from "@/components/HomeLead";
import { RecentDays } from "@/components/RecentDays";
import type { Metadata } from "next";
import { lastCompleteDay, utcToday } from "@/lib/api";
import { NEUTRAL_BAND } from "@/lib/format";
import {
  OG_SITE_NAME,
  ORG,
  ORG_REF,
  SCORER_NAME,
  SITE_NAME,
  SITE_URL,
} from "@/lib/site";
import { ACTIVE_SOURCE_COUNT, type Headline } from "@/lib/types";

const HOME_TITLE = `${SITE_NAME}: How ${ACTIVE_SOURCE_COUNT} News Outlets Cover AI, Daily`;
const HOME_DESCRIPTION = `A daily index of media sentiment toward AI. Claude scores every AI headline from ${ACTIVE_SOURCE_COUNT} outlets — NYT, TechCrunch, The Verge, Wired, Bloomberg, BBC and more — on a −1 to +1 scale, updated several times a day.`;

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: "/",
    siteName: OG_SITE_NAME,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  },
};

// Dataset markup gets the index into Google Dataset Search; WebSite ties the
// pages together for regular search. Rebuilt on each ISR revalidation so the
// temporal coverage tracks the data.
// The Organization node carries the same @id as on veterandesign.com, so the
// two sites' graphs resolve to one organization.
function buildJsonLd(firstDate: string | null, lastDate: string | null) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORG,
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        alternateName: ["sentimentindex.ai", "AI News Sentiment Index"],
        description:
          `A daily index of media sentiment toward AI across ${ACTIVE_SOURCE_COUNT} major news outlets.`,
        publisher: ORG_REF,
      },
      {
        "@type": "Dataset",
        "@id": `${SITE_URL}/#dataset`,
        name: "AI Sentiment Index — daily media sentiment toward AI",
        description:
          `Daily mean sentiment scores (−1.0 anti-AI to +1.0 pro-AI) for AI news coverage across ${ACTIVE_SOURCE_COUNT} major outlets including NYT, TechCrunch, The Verge, Wired, Bloomberg and BBC. Each headline is scored for its stance toward AI by ${SCORER_NAME}; updated several times a day.`,
        url: SITE_URL,
        sameAs: "https://github.com/bradshroyer/aisentimentindex",
        creator: ORG_REF,
        publisher: ORG_REF,
        ...(firstDate && lastDate
          ? { temporalCoverage: `${firstDate}/${lastDate}` }
          : {}),
        // The newest day with data: the dataset gains rows on every ingest.
        ...(lastDate ? { dateModified: lastDate } : {}),
        isAccessibleForFree: true,
        // Canonical URL so Google recognizes the license (a repo blob URL reads
        // as "unspecified" in Dataset Search)
        license: "https://spdx.org/licenses/MIT.html",
        // Weekly export committed by .github/workflows/export.yml
        distribution: [
          // Live, CDN-cached endpoints (documented at /data)
          {
            "@type": "DataDownload",
            name: "Daily index (JSON API)",
            encodingFormat: "application/json",
            contentUrl: `${SITE_URL}/api/v1/daily`,
          },
          {
            "@type": "DataDownload",
            name: "Daily index (CSV)",
            encodingFormat: "text/csv",
            contentUrl: `${SITE_URL}/api/v1/daily.csv`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl:
              "https://raw.githubusercontent.com/bradshroyer/aisentimentindex/main/data/export/daily_scores.json",
          },
          {
            "@type": "DataDownload",
            encodingFormat: "text/csv",
            contentUrl:
              "https://raw.githubusercontent.com/bradshroyer/aisentimentindex/main/data/export/headlines.csv",
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl:
              "https://raw.githubusercontent.com/bradshroyer/aisentimentindex/main/data/export/headlines.json",
          },
        ],
        keywords: [
          "AI sentiment",
          "media sentiment analysis",
          "AI news coverage",
          "artificial intelligence",
          "news sentiment index",
        ],
        measurementTechnique:
          `LLM-based stance classification (${SCORER_NAME}) with lexicon fallback`,
        variableMeasured: {
          "@type": "PropertyValue",
          name: "Mean daily sentiment toward AI",
          minValue: -1,
          maxValue: 1,
        },
      },
    ],
  };
}

// Ingest runs several times a day (GitHub Actions); a 6h window keeps ISR
// writes down, and /api/revalidate refreshes sooner when configured.
export const revalidate = 21600;

export default async function Home() {
  const since = headlinesSince();
  const [dailyScores, headlines] = await Promise.all([
    fetchDailyScores(),
    fetchHeadlines(since),
  ]);

  // Computed once here and passed down, so the client's first render agrees
  // with the server HTML. It is the UTC date at render time; the page is ISR
  // cached, so the dashboard labels the partial day by its date.
  const todayUtc = utcToday();
  const latestDate = dailyScores[dailyScores.length - 1]?.date ?? null;
  const through = lastCompleteDay(dailyScores, todayUtc)?.date ?? null;
  // The only rows that bring their `rationale` to this page, not 35 days' worth.
  // Two each way: the second only tells whether the first is tied.
  const extremes = through ? await fetchExtremeHeadlines(through, through, 2) : null;
  const strongest = (rows: Headline[] = [], sign: 1 | -1): LeadStory | null =>
    rows[0] && rows[0].score * sign > NEUTRAL_BAND
      ? { headline: rows[0], tied: rows[1]?.score === rows[0].score }
      : null;
  const positive = strongest(extremes?.positive, 1);
  const negative = strongest(extremes?.negative, -1);
  const jsonLd = buildJsonLd(
    dailyScores[0]?.date ?? null,
    dailyScores[dailyScores.length - 1]?.date ?? null
  );

  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* JSON-LD is built from our own constants and DB dates; `<` is escaped
          so no value can ever close the script tag early. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <SiteHeader
        tagline={`How ${ACTIVE_SOURCE_COUNT} news outlets cover AI, every headline scored daily for its stance toward AI.`}
      >
        {latestDate && <DataFreshness latestDate={latestDate} />}
      </SiteHeader>

      {through && (
        <HomeLead dailyScores={dailyScores} through={through} positive={positive} negative={negative} />
      )}

      <Dashboard
        dailyScores={dailyScores}
        initialHeadlines={headlines}
        initialSince={since}
        todayUtc={todayUtc}
        summary={through && <RecentDays dailyScores={dailyScores} through={through} />}
      />
    </main>
  );
}
