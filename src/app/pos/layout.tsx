import type { Viewport } from "next";
import type { ReactNode } from "react";

/**
 * Till screens only: pinch-zoom off, so fast taps on the touch terminal never zoom the
 * grid by accident. Merged with the root viewport (width, initialScale, themeColor).
 */
export const viewport: Viewport = {
  maximumScale: 1,
  userScalable: false,
};

export default function PosLayout({ children }: { children: ReactNode }) {
  return children;
}
