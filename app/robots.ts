import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Open to every crawler. No `Host:` line: it is a Yandex-only directive that
// other crawlers ignore or flag, and the canonical host is already set by the
// www → apex redirect and each page's canonical link.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
