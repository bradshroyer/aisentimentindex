"use client";

import { createContext, useContext } from "react";

// Facts about the site that the server knows and a client component needs.
// The root layout (a server component) fills this in; the footer, which is
// also rendered inside the client Dashboard, reads it.

export interface SiteFlags {
  /** At least one weekly note is published, so /weekly exists. */
  weeklyNotes: boolean;
}

const Flags = createContext<SiteFlags>({ weeklyNotes: false });

export function SiteFlagsProvider({ value, children }: { value: SiteFlags; children: React.ReactNode }) {
  return <Flags.Provider value={value}>{children}</Flags.Provider>;
}

export function useSiteFlags(): SiteFlags {
  return useContext(Flags);
}
