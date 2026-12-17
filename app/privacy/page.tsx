import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, SITE_HOST, SITE_URL, pageMeta } from "@/lib/site";
import { longDate } from "@/lib/format";
import { PER_IP_LIMITS } from "@/lib/mcp/guard";
import { SUPPORT_URL } from "@/lib/mcp/server";
import { SiteHeader } from "@/components/SiteHeader";
import { MethodologyFooter } from "@/components/MethodologyFooter";
import {
  Breadcrumbs,
  JsonLd,
  LINK_CLASS,
  Mono,
  SectionHeading,
  SectionLabel,
  breadcrumbJsonLd,
  type Crumb,
} from "@/components/content";

// Privacy policy for the site, the public API and the MCP server. Static.
// Anthropic's connector directory requires one covering collection, use and
// storage, third-party sharing, retention and contact. Keep it true to the
// code: if logging, analytics, caching or the rate limiter change, change
// this page in the same commit and bump UPDATED.
// Log retention: Vercel Pro keeps runtime logs 1 day, 30 with Observability
// Plus; the team has an observability entitlement, so the page says 30.

const UPDATED = "2026-12-16";

const DESCRIPTION =
  "What the AI Sentiment Index website, API and MCP server collect, why, who processes it and how long it is kept.";

export const metadata: Metadata = pageMeta({
  title: "Privacy",
  description: DESCRIPTION,
  path: "/privacy",
});

const CRUMBS: Crumb[] = [{ label: "Dashboard", href: "/" }, { label: "Privacy" }];

const HOUR_LIMIT = Math.max(...PER_IP_LIMITS.map((l) => l.windowMs)) / 3_600_000;

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="font-serif text-xl tracking-tight">{title}</h3>
      <div className="space-y-3 text-sm text-text-secondary leading-relaxed">{children}</div>
    </div>
  );
}

export default function PrivacyPage() {
  return (
    <main id="content" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <JsonLd data={breadcrumbJsonLd(SITE_URL, CRUMBS, "/privacy")} />
      <SiteHeader className="mb-10" ownHeading tagline={<>Privacy &mdash; what is collected and why.</>} />

      <div className="max-w-2xl mx-auto space-y-14">
        <header className="animate-in space-y-5">
          <Breadcrumbs items={CRUMBS} />
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight leading-tight">Privacy</h1>
          <p className="font-serif italic text-xl sm:text-2xl text-text-secondary leading-snug">
            The index has <span className="text-text-primary">no accounts, no cookies and no ads</span>. It collects
            as little as running a public website allows.
          </p>
          <p className="text-sm text-text-secondary leading-relaxed">
            This policy covers {SITE_HOST}: the website, the public API under <Mono>/api/v1</Mono> and the MCP server
            at <Mono>/mcp</Mono>. They are built and run by Veteran Design. Last updated {longDate(UPDATED)}.
          </p>
        </header>

        <section id="website" className="animate-in delay-1 scroll-mt-10 space-y-8">
          <div>
            <SectionLabel>01 &middot; Website and API</SectionLabel>
            <SectionHeading>Visiting the site</SectionHeading>
          </div>
          <Block title="What is collected">
            <p>
              Page views are counted with Cloudflare Web Analytics, which sets no cookies and does not track you across
              sites. It reports aggregate figures such as pages viewed, referring sites and country. The API and the MCP
              server load no analytics at all.
            </p>
            <p>
              Like any web server, the hosting platform receives each request&rsquo;s IP address, user agent, path and
              time in order to deliver the page and protect the site from abuse.
            </p>
          </Block>
        </section>

        <section id="mcp" className="animate-in delay-2 scroll-mt-10 space-y-8">
          <div>
            <SectionLabel>02 &middot; MCP server</SectionLabel>
            <SectionHeading>Using the index from Claude or another AI app</SectionHeading>
          </div>
          <Block title="What the server receives">
            <p>
              When an AI app calls one of the{" "}
              <Link href="/mcp-docs" className={LINK_CLASS}>
                MCP tools
              </Link>
              , the server receives the tool&rsquo;s name and arguments (for example a date, an outlet, or the words of
              a headline search), the app&rsquo;s name and version, and the request&rsquo;s IP address and user agent.
              It never receives your conversation, your name or your account. When you use the connector in Claude, the
              request comes from Anthropic&rsquo;s servers, so the IP address is Anthropic&rsquo;s, not yours.
            </p>
          </Block>
          <Block title="How it is used and how long it is kept">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Tool arguments are used to answer the call. They are not logged or stored with any identifier.</li>
              <li>
                To limit how often one address can call the server, its IP address is counted in the server&rsquo;s
                memory and forgotten within {HOUR_LIMIT === 1 ? "an hour" : `${HOUR_LIMIT} hours`}. It is never written
                to storage.
              </li>
              <li>
                Answers are cached for up to six hours so repeated calls don&rsquo;t reach the database. A cached search
                is filed under its words, dates and outlet; the cache holds no IP address or other identifier.
              </li>
              <li>
                The hosting platform&rsquo;s request logs (path, time, status, user agent) are kept for up to 30 days and
                used only to find faults. Errors are logged without the tool&rsquo;s arguments.
              </li>
            </ul>
          </Block>
        </section>

        <section id="sharing" className="animate-in delay-3 scroll-mt-10 space-y-8">
          <div>
            <SectionLabel>03 &middot; Sharing</SectionLabel>
            <SectionHeading>Who else processes data</SectionHeading>
          </div>
          <Block title="Service providers only">
            <p>Nothing is sold, rented or shared for advertising. Three providers process data to run the service:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <a href="https://vercel.com/legal/privacy-policy" className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
                  Vercel
                </a>{" "}
                hosts the site, the API and the MCP server, and receives every request.
              </li>
              <li>
                <a href="https://supabase.com/privacy" className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
                  Supabase
                </a>{" "}
                hosts the database. It receives the server&rsquo;s queries (dates, outlets, search words), never your IP
                address.
              </li>
              <li>
                <a href="https://www.cloudflare.com/privacypolicy/" className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
                  Cloudflare
                </a>{" "}
                provides the website&rsquo;s cookieless page-view counts.
              </li>
            </ul>
            <p>
              The headlines the index scores are published by news outlets; the index stores their titles, links and
              public feed text, not anything about you.
            </p>
          </Block>
        </section>

        <section id="contact" className="animate-in delay-4 scroll-mt-10 space-y-8">
          <div>
            <SectionLabel>04 &middot; Contact</SectionLabel>
            <SectionHeading>Questions and changes</SectionHeading>
          </div>
          <Block title="Contact">
            <p>
              For privacy questions, requests or security reports, email Veteran Design at{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className={LINK_CLASS}>
                {CONTACT_EMAIL}
              </a>
              . Bugs and data problems can also go to the{" "}
              <a href={SUPPORT_URL} className={LINK_CLASS} target="_blank" rel="noopener noreferrer">
                project&rsquo;s GitHub issues
              </a>
              . The index keeps no personal data it could look up, correct or delete, beyond the short-lived logs above.
            </p>
          </Block>
          <Block title="Changes">
            <p>If what is collected changes, this page changes first, with a new date at the top.</p>
          </Block>
        </section>
      </div>

      <MethodologyFooter />
    </main>
  );
}
