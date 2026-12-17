import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, SITE_URL, pageMeta } from "@/lib/site";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { PER_IP_LIMITS } from "@/lib/mcp/guard";
import { SERVER_NAME, SUPPORT_URL } from "@/lib/mcp/server";
import {
  DAY_PAGE_DEFAULT,
  DAY_PAGE_MAX,
  SEARCH_MAX_RESULTS,
  SEARCH_PAGE_DEFAULT,
  SEARCH_PAGE_MAX,
  SERIES_PAGE_DAYS,
} from "@/lib/mcp/tools";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  Code,
  JsonLd,
  LINK_CLASS,
  Mono,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

// Docs for the MCP server at /mcp (app/mcp/route.ts, lib/mcp/). Fully static:
// no database query, so the footer goes without the dataset figures. Limits
// and page sizes are imported from lib/mcp so the page can't drift from the
// server.

const ENDPOINT = `${SITE_URL}/mcp`;

const DESCRIPTION = `Connect Claude or any MCP client to the AI Sentiment Index: daily media sentiment toward AI across ${ACTIVE_SOURCE_COUNT} outlets, outlet rankings and scored headlines. Free, read-only, no sign-in.`;

export const metadata: Metadata = pageMeta({
  title: "MCP server for Claude",
  description: DESCRIPTION,
  path: "/mcp-docs",
});

const CRUMBS: Crumb[] = [
  { label: "Dashboard", href: "/" },
  { label: "Data & API", href: "/data" },
  { label: "MCP server" },
];

const [PER_MINUTE, PER_HOUR] = PER_IP_LIMITS;

const TOOLS: { name: string; args: string; body: string }[] = [
  {
    name: "get_latest",
    args: "none",
    body: "The last complete day's reading (mean, change from the day before, positive / neutral / negative counts), the 7- and 30-day means, each outlet's mean that day, and today's partial reading if there is one.",
  },
  {
    name: "get_daily_series",
    args: "start, end (YYYY-MM-DD), outlet, cursor (all optional)",
    body: `The index for each day in a range, oldest first, for all outlets or one, plus the range's overall mean. Defaults to the last 30 days; up to ${SERIES_PAGE_DAYS} days per call, with a cursor for the rest.`,
  },
  {
    name: "get_outlet_rankings",
    args: "window: last_30_days, last_365_days or all_time (optional)",
    body: "Each outlet's mean over the window, ranked most positive to most critical, with headline counts. Outlets with few headlines in a window are flagged.",
  },
  {
    name: "get_day",
    args: "date (required); outlet, sort (newest, most_positive, most_negative), limit, cursor",
    body: `One day's mean, counts and per-outlet means, and its headlines: title, outlet, score, the scoring model's one-line reason, and link. ${DAY_PAGE_DEFAULT} per page by default, up to ${DAY_PAGE_MAX}.`,
  },
  {
    name: "search_headlines",
    args: "query (required); start, end, outlet, limit, cursor",
    body: `Headlines whose titles contain every word of the query, newest first, with score, reason and link. Titles only, not article text. ${SEARCH_PAGE_DEFAULT} per page by default, up to ${SEARCH_PAGE_MAX}; ${SEARCH_MAX_RESULTS} in all.`,
  },
  {
    name: "get_methodology",
    args: "none",
    body: "What the score measures, the scoring model, weighting, UTC days, the two collection eras and the known limitations, with the outlet list and how to cite the index.",
  },
];

const EXAMPLES: { prompt: string; tools: string; result: string }[] = [
  {
    prompt: "How are the major news outlets covering AI right now, and which ones are the most critical?",
    tools: "get_latest, then get_outlet_rankings",
    result:
      "The last complete day's reading with its date, the 7- and 30-day means, and the outlets ranked over the past 30 days and the past year, with headline counts so thin samples are visible.",
  },
  {
    prompt: "Why was AI sentiment so negative on December 4, 2026? Show me the most negative headlines that day.",
    tools: "get_day with sort: most_negative",
    result:
      "That day's mean and per-outlet breakdown, and its most negative headlines, each with the scoring model's one-line reason and a link to the article, plus a link to the day's page on the site.",
  },
  {
    prompt: "How has coverage of Nvidia been scored this year? Compare Bloomberg and CNBC.",
    tools: "search_headlines with query: Nvidia (once per outlet), and get_daily_series with outlet for the overall trend",
    result:
      "Matching headlines with their scores and reasons, newest first, and each outlet's daily series and mean for the period. Claude can then say where the two outlets differ, with examples.",
  },
];

const TROUBLE: { problem: string; fix: React.ReactNode }[] = [
  {
    problem: "The connector won't connect",
    fix: (
      <>
        Check the URL is exactly <Mono>{ENDPOINT}</Mono> (https, no trailing path). The server needs no sign-in, so
        leave any OAuth fields empty. On a Team or Enterprise plan, an owner may need to add the connector first.
      </>
    ),
  },
  {
    problem: "“Rate limit exceeded” (HTTP 429)",
    fix: (
      <>
        Each address may make {PER_MINUTE.max} requests a minute and {PER_HOUR.max} an hour. The error says how many
        seconds to wait. The data changes only a few times a day, so repeating a call rarely returns anything new.
      </>
    ),
  },
  {
    problem: "“Origin not allowed” (HTTP 403)",
    fix: (
      <>
        Browser-based clients must run on claude.ai, claude.com or localhost. Server-side clients (Claude&rsquo;s
        connectors, Claude Code, scripts) send no Origin header and are not affected.
      </>
    ),
  },
  {
    problem: "A tool returns an error message",
    fix: (
      <>
        Errors say what went wrong: a date outside the data, an invalid cursor, a search with no usable words. If one
        reads &ldquo;could not be read just now&rdquo;, the database was unreachable; try again in a minute, and{" "}
        <a href={SUPPORT_URL} className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
          report it
        </a>{" "}
        if it persists.
      </>
    ),
  },
];

export default function McpDocsPage() {
  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, "/mcp-docs")} />
      <SiteHeader className="mb-10" ownHeading tagline={<>MCP server &mdash; the index inside Claude.</>} />

      <div className="max-w-2xl mx-auto space-y-14">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">MCP server</h1>
          <p className="font-serif italic text-xl sm:text-2xl text-text-secondary leading-snug">
            Ask Claude about AI news coverage and get answers{" "}
            <span className="text-text-primary">from the index itself</span>, with dates and sources.
          </p>
          <p className="text-sm text-text-secondary leading-relaxed">
            The AI Sentiment Index runs a{" "}
            <a href="https://modelcontextprotocol.io" className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
              Model Context Protocol
            </a>{" "}
            server with six read-only tools over the same data as this site: the daily index, outlet rankings and
            every scored headline. It is free, needs no account or key, and can&rsquo;t change anything.
          </p>
        </header>

        <section id="connect" className="animate-in delay-1 scroll-mt-10">
          <SectionLabel>01 &middot; Connect</SectionLabel>
          <SectionHeading>Setup</SectionHeading>
          <p className="text-sm text-text-secondary leading-relaxed mb-4">
            The server speaks Streamable HTTP at one address:
          </p>
          <Code label="Server URL">{ENDPOINT}</Code>

          <h3 className="font-serif text-xl tracking-tight mt-8 mb-2">Claude (web, desktop and mobile)</h3>
          <ol className="list-decimal pl-5 space-y-1.5 text-sm text-text-secondary leading-relaxed">
            <li>
              Open <span className="text-text-primary">Settings &rarr; Connectors</span> and choose{" "}
              <span className="text-text-primary">Add custom connector</span>.
            </li>
            <li>
              Name it &ldquo;AI Sentiment Index&rdquo; and paste the URL above. Leave the advanced (OAuth) settings
              empty.
            </li>
            <li>Turn the connector on for a chat from the tools menu, then ask a question like the ones below.</li>
          </ol>

          <h3 className="font-serif text-xl tracking-tight mt-8 mb-2">Claude Code</h3>
          <Code label="Add the server to Claude Code">{`claude mcp add --transport http ${SERVER_NAME} ${ENDPOINT}`}</Code>

          <h3 className="font-serif text-xl tracking-tight mt-8 mb-2">Other MCP clients and testing</h3>
          <p className="text-sm text-text-secondary leading-relaxed mb-3">
            Any client that supports remote servers over Streamable HTTP works, on protocol revisions from 2025 on.
            To try the tools by hand, run MCP Inspector, choose the Streamable HTTP transport and enter the URL:
          </p>
          <Code label="Run MCP Inspector">{`npx @modelcontextprotocol/inspector`}</Code>
          <p className="text-sm text-text-secondary leading-relaxed mt-3 mb-3">Or list the tools from the command line:</p>
          <Code label="List tools with MCP Inspector's CLI">{`npx @modelcontextprotocol/inspector --cli ${ENDPOINT} \\
  --transport http --method tools/list`}</Code>
        </section>

        <section id="tools" className="animate-in delay-2 scroll-mt-10">
          <SectionLabel>02 &middot; Tools</SectionLabel>
          <SectionHeading>Six read-only tools</SectionHeading>
          <ul className="space-y-3">
            {TOOLS.map((t) => (
              <li key={t.name} className="rounded-xl border border-border bg-card card-glow p-4 sm:p-5">
                <p className="font-mono text-sm text-text-primary">{t.name}</p>
                <p className="text-[11px] font-mono text-text-tertiary mt-1">Arguments: {t.args}</p>
                <p className="text-xs text-text-secondary leading-relaxed mt-2">{t.body}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-3 text-sm text-text-secondary leading-relaxed mt-6">
            <p>Every response includes:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <Mono>as_of</Mono>: the last complete UTC day. Summary figures run through that day. The current day is
                still being collected, so it appears only where marked <Mono>in_progress</Mono>.
              </li>
              <li>
                <Mono>attribution</Mono>, and a link to the matching page on this site.
              </li>
              <li>
                Scores on the same scale as the site: &minus;1.0 (anti-AI) to +1.0 (pro-AI), headline-weighted means.
              </li>
            </ul>
            <p>
              Headlines come back as title, outlet, date, score, reason and link. Titles belong to their publishers;
              each result links to the original article. Lists that can grow return a <Mono>next_cursor</Mono>; pass
              it back with the same arguments for the next page.
            </p>
          </div>
        </section>

        <section id="examples" className="animate-in delay-3 scroll-mt-10">
          <SectionLabel>03 &middot; Examples</SectionLabel>
          <SectionHeading>Three things to ask</SectionHeading>
          <ol className="space-y-4">
            {EXAMPLES.map((e, i) => (
              <li key={e.prompt} className="rounded-xl border border-border bg-card card-glow p-4 sm:p-5">
                <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-text-tertiary mb-2">
                  Example {i + 1}
                </p>
                <p className="font-serif italic text-base sm:text-lg text-text-primary leading-snug">
                  &ldquo;{e.prompt}&rdquo;
                </p>
                <p className="text-[11px] font-mono text-text-tertiary mt-3">Tools: {e.tools}</p>
                <p className="text-xs text-text-secondary leading-relaxed mt-2">{e.result}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="limits" className="animate-in delay-4 scroll-mt-10">
          <SectionLabel>04 &middot; Limits</SectionLabel>
          <SectionHeading>Limits and freshness</SectionHeading>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-text-secondary leading-relaxed">
            <li>
              {PER_MINUTE.max} requests a minute and {PER_HOUR.max} an hour per address. Claude&rsquo;s own servers share
              a larger allowance.
            </li>
            <li>
              Answers are cached and refresh after each ingest, several times a day, the same cadence as this site.
            </li>
            <li>
              The numbers mean what they mean on the site. Read the{" "}
              <Link href="/methodology" className={LINK_CLASS}>
                methodology
              </Link>
              , especially the{" "}
              <Link href="/methodology#collection-eras" className={LINK_CLASS}>
                collection eras
              </Link>
              : comparisons across spring 2026 mix a change of method with a change over time.
            </li>
            <li>There is no uptime guarantee. Tool names and existing fields will not change meaning.</li>
          </ul>
        </section>

        <section id="troubleshooting" className="animate-in delay-4 scroll-mt-10">
          <SectionLabel>05 &middot; Troubleshooting</SectionLabel>
          <SectionHeading>If something goes wrong</SectionHeading>
          <dl className="rounded-xl border border-border bg-card card-glow overflow-hidden">
            {TROUBLE.map((t) => (
              <div key={t.problem} className="px-4 py-3 border-b border-border last:border-b-0">
                <dt className="text-xs text-text-primary font-medium">{t.problem}</dt>
                <dd className="text-xs text-text-secondary leading-relaxed mt-1">{t.fix}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="privacy" className="animate-in delay-5 scroll-mt-10">
          <SectionLabel>06 &middot; Privacy and support</SectionLabel>
          <SectionHeading>What the server keeps</SectionHeading>
          <p className="text-sm text-text-secondary leading-relaxed">
            The server sees only the tool calls a client sends, never your conversation. It keeps no accounts and stores
            no tool arguments; your address is held in memory for rate limiting only. The details are in the{" "}
            <Link href="/privacy" className={LINK_CLASS}>
              privacy policy
            </Link>
            . Questions or support: email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className={LINK_CLASS}>
              {CONTACT_EMAIL}
            </a>
            . Bugs and data problems can also go to{" "}
            <a href={SUPPORT_URL} className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
              GitHub issues
            </a>
            .
          </p>
        </section>
      </div>

      <MethodologyFooter />
    </main>
  );
}
