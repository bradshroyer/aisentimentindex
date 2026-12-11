import { ImageResponse } from "next/og";
import { OG_SIZE } from "@/lib/og";
import { SITE_HOST } from "@/lib/site";
import { TRACKER } from "@/lib/neuralese";

export const alt = "What is neuralese? An explainer and a tracker of news coverage, from the AI Sentiment Index";
export const size = OG_SIZE;
export const contentType = "image/png";

// Share card for /neuralese. Without it the page shared the homepage card (the
// index value and sparkline), which says nothing about this page. Built from the
// committed tracker file, so it is static and changes when the weekly refresh
// redeploys, like the page.
export default function Image() {
  const stories = TRACKER.coverage.count;
  const outlets = TRACKER.coverage.by_source.length;
  const META = {
    display: "flex",
    alignItems: "center",
    gap: 12,
    fontSize: 20,
    color: "#78716C",
    fontFamily: "monospace",
    textTransform: "uppercase",
    letterSpacing: "0.1em",
  } as const;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "80px",
          background: "#0C0A09",
          color: "#F5F0EB",
          fontFamily: "Georgia, serif",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ width: 48, height: 4, background: "#F59E0B", borderRadius: 2, marginBottom: 24 }} />
          <div style={META}>
            <span>AI Sentiment Index</span>
            <span style={{ color: "#F59E0B" }}>&middot;</span>
            <span>Explainer and tracker</span>
          </div>
          <div style={{ fontSize: 88, fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.02em", marginTop: 20 }}>
            What is neuralese?
          </div>
          <div style={{ fontSize: 38, lineHeight: 1.3, color: "#D6D3D1", marginTop: 28, maxWidth: 1000 }}>
            An AI model reasoning in internal vectors instead of words, and how often the news covers it.
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", width: "100%" }}>
          <div style={META}>
            <span>{stories.toLocaleString("en-US")} tracked stories</span>
            <span style={{ color: "#F59E0B" }}>&middot;</span>
            <span>{outlets} outlets</span>
            <span style={{ color: "#F59E0B" }}>&middot;</span>
            <span>updated weekly</span>
          </div>
          <div style={{ fontSize: 20, color: "#78716C", fontFamily: "monospace" }}>{SITE_HOST}</div>
        </div>
      </div>
    ),
    { ...OG_SIZE }
  );
}
