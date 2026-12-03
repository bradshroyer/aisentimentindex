import { OG_SIZE, scoreCardImage } from "@/lib/og";
import { changePhrase, getNote, visibleNotes } from "@/lib/weekly";
import RootImage from "@/app/opengraph-image";

export const alt = "AI Sentiment Index — one week of media sentiment toward AI";
export const size = OG_SIZE;
export const contentType = "image/png";

// Share card for a weekly note: the week and its reading, from the note's
// own record (no fetch). The notes are static, so every card is rendered at
// build time and any other week is a 404 (as the page is), not a fresh render
// per request.
export const dynamicParams = false;

export function generateStaticParams() {
  return visibleNotes().map((n) => ({ week: n.week }));
}

export default async function Image({ params }: { params: Promise<{ week: string }> }) {
  const { week } = await params;
  const note = getNote(week);
  if (note) {
    const { index } = note.facts;
    try {
      return scoreCardImage({
        eyebrow: `Weekly note · week ${note.number}`,
        heading: note.label,
        mean: index.mean,
        count: index.count,
        pos: index.pos,
        neg: index.neg,
        neu: index.neu,
        note: changePhrase(note.facts) || undefined,
      });
    } catch {
      // fall through to the site card (a render failure, not a missing week)
    }
  }
  return RootImage();
}
