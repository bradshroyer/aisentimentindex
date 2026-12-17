// The site's mark: one bar each side of a zero line, positive above and
// critical below, the same shape the outlet tables draw. Used by the favicon
// and the iOS icon.
export function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32">
      <rect x="16" y="7" width="12" height="7" rx="1.5" fill="#34D399" />
      <rect x="4" y="18" width="12" height="7" rx="1.5" fill="#FB7185" />
      <rect x="15" y="3" width="2" height="26" rx="1" fill="#F5F0EB" />
    </svg>
  );
}
