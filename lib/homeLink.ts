// "Take me home" from a link to exactly "/". Next's router can answer such a
// click with the query the page was first opened with (/?source=…), so the
// Dashboard can't rely on the address alone to know it should start clean.

let pending = false;

/** True for a plain click on a link to "/", not one that opens a new tab. */
export function isHomeClick(e: MouseEvent): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  return e.target instanceof Element && e.target.closest('a[href="/"]') !== null;
}

/** Recorded by SiteNav, on every page but the homepage. */
export function requestHome(): void {
  pending = true;
}

/** Read once by the Dashboard when it mounts. */
export function takeHomeRequest(): boolean {
  const was = pending;
  pending = false;
  return was;
}
