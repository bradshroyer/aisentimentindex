import type { Metadata } from "next";

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://sentimentindex.ai";

export const SITE_HOST = new URL(SITE_URL).host;

export const SITE_NAME = "AI Sentiment Index";

/** Veteran Design's contact address: privacy, security and MCP support (/privacy, /mcp-docs). */
export const CONTACT_EMAIL = "hello@veterandesign.com";

/** og:site_name — the name plus the domain, so a shared card names both. */
export const OG_SITE_NAME = `${SITE_NAME} (${SITE_HOST})`;

// The model that scores headlines. Mirrors CLAUDE_MODEL in
// scripts/fetch_and_build.py — change both together.
export const SCORER_NAME = "Claude Opus";
export const SCORER_MODEL_ID = "claude-opus-5-5";

// ── Identity (JSON-LD) ──
// The same @ids Veteran Design's site uses (veterandesign/src/lib/seo.ts), so
// search engines join the two graphs into one person and one organization.
// Veteran Design is the index's creator and publisher, and the name the site
// credits. PERSON stays for the /about profile, which says who runs it.

const VD_SITE = "https://www.veterandesign.com";

export const ORG = {
  "@type": "Organization",
  "@id": `${VD_SITE}/#organization`,
  name: "Veteran Design",
  url: VD_SITE,
} as const;

export const PERSON = {
  "@type": "Person",
  "@id": `${VD_SITE}/#brad-shroyer`,
  name: "Brad Shroyer",
  url: "https://www.bradshroyer.com",
  worksFor: { "@id": ORG["@id"] },
  sameAs: [
    "https://www.bradshroyer.com",
    "https://bradshroyer.dev",
    "https://www.linkedin.com/in/bshroyer/",
    "https://github.com/bradshroyer",
  ],
} as const;

/** A JSON-LD reference to ORG, for creator/publisher fields. */
export const ORG_REF = { "@id": ORG["@id"] } as const;

/** A JSON-LD reference to PERSON, for the /about profile. */
export const PERSON_REF = { "@id": PERSON["@id"] } as const;

/**
 * An outbound link to Veteran Design, tagged so VD's analytics (GA4) can
 * attribute the visit: utm_source=sentimentindex, utm_medium=referral, and
 * utm_campaign naming the page the link sits on (about, footer, methodology,
 * data). Render these with rel="noopener" but not "noreferrer", which would
 * strip the referrer VD's analytics also uses. The footer credit carries one
 * on every page; other VD links stay off the dashboard and the day, week,
 * month and year pages, the index's neutral data surfaces.
 */
export function vdUrl(path: "/" | "/ai-integration" | `/notes/${string}`, campaign: string): string {
  const q = new URLSearchParams({
    utm_source: "sentimentindex",
    utm_medium: "referral",
    utm_campaign: campaign,
  });
  return `${VD_SITE}${path}?${q}`;
}

// ── Page metadata ──

/** The site-wide share card (app/opengraph-image.tsx). */
const DEFAULT_SHARE_IMAGE = "/opengraph-image";

/**
 * Title, description, canonical and matching Open Graph + Twitter blocks for
 * a page, so its share card carries its own title rather than whatever the
 * layout or the homepage set. `title` is the short page title; the layout
 * template appends the site name. `image` defaults to the site-wide card:
 * setting `openGraph`/`twitter` on a page drops the images it would otherwise
 * inherit from the root segment.
 */
export function pageMeta({
  title,
  description,
  path,
  image,
  type = "website",
}: {
  title: string;
  description: string;
  path: string;
  image?: string;
  /** "article" for dated pages (day, month). */
  type?: "website" | "article";
}): Metadata {
  const fullTitle = `${title} · ${SITE_NAME}`;
  const images = [image ?? DEFAULT_SHARE_IMAGE];
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: fullTitle,
      description,
      url: path,
      siteName: OG_SITE_NAME,
      type,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images,
    },
  };
}
