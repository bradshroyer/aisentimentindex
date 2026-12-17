import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, DM_Sans } from "next/font/google";
import "./globals.css";
import { OG_SITE_NAME, SITE_NAME, SITE_URL } from "@/lib/site";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";
import { Analytics } from "@/components/Analytics";
import { SiteFlagsProvider } from "@/components/SiteFlags";
import { publishedNotes } from "@/lib/weekly";

const instrumentSerif = Instrument_Serif({
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-serif",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

const dmSans = DM_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const siteUrl = new URL(SITE_URL);

const DESCRIPTION =
  `A daily index of media sentiment toward AI. Claude scores every AI headline from ${ACTIVE_SOURCE_COUNT} outlets — NYT, TechCrunch, The Verge, Wired, Bloomberg, BBC and more — on a −1 to +1 scale, updated several times a day.`;

// Defaults for every page. The homepage sets its own title (app/page.tsx).
// No twitter title/description here: Next inherits them into every page that
// doesn't set its own, so subpages would share the homepage's — pages set
// them through pageMeta() (lib/site.ts) instead.
export const metadata: Metadata = {
  title: {
    default: SITE_NAME,
    // Kept short: no domain suffix in titles.
    template: `%s · ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  metadataBase: siteUrl,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: SITE_NAME,
    description: DESCRIPTION,
    url: "/",
    siteName: OG_SITE_NAME,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${instrumentSerif.variable} ${jetbrainsMono.variable} ${dmSans.variable} antialiased`} suppressHydrationWarning>
      <head>
        {/* In the head directly rather than metadata.alternates: each page
            sets its own alternates (canonical), which would drop this. */}
        <link
          rel="alternate"
          type="application/rss+xml"
          title="AI Sentiment Index — daily readings"
          href="/feed.xml"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('theme');var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark')}catch(e){}})()`,
          }}
        />
      </head>
      <body className="min-h-screen bg-bg text-text-primary font-sans transition-colors">
        {/* Every page's <main> carries id="content". */}
        <a
          href="#content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-md focus:bg-accent focus:text-on-accent focus:px-3 focus:py-2 focus:text-xs focus:font-mono"
        >
          Skip to content
        </a>
        {/* The footer links to /weekly only once a note is published. */}
        <SiteFlagsProvider value={{ weeklyNotes: publishedNotes().length > 0 }}>{children}</SiteFlagsProvider>
        <Analytics />
      </body>
    </html>
  );
}
