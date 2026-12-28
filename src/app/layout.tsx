import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { after, connection } from "next/server";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { isPublicDemoRequested } from "@/lib/public-demo/config";
import { runDemoCatchUp } from "@/lib/public-demo/simulate";
import { isPublicDemoForDisplay } from "@/lib/public-demo/state";
import "./globals.css";

// Self-hosted (no build-time fetch from Google Fonts).
export const metadata: Metadata = {
  title: {
    default: "Huerta",
    template: "%s · Huerta",
  },
  description: "TPV y gestión de stock para 3 fruterías",
  robots: { index: false, follow: false },
};

// Owner and login screens must stay zoomable (WCAG 1.4.4); only the till turns
// pinch-zoom off, in src/app/pos/layout.tsx.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f5",
};

function Document({ banner, children }: Readonly<{ banner?: React.ReactNode; children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${GeistSans.variable} ${GeistMono.variable} h-full`}>
      <body className="min-h-full bg-canvas text-ink antialiased">
        {banner}
        {children}
      </body>
    </html>
  );
}

/** Reached with PUBLIC_DEMO=1 only; the banner and the simulation also need the database's mark. */
async function PublicDemoDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const demo = await isPublicDemoForDisplay();
  // Catch the fake trade up after the response: the visitor never waits for it.
  if (demo) after(() => runDemoCatchUp());
  return <Document banner={demo && <DemoBanner />}>{children}</Document>;
}

// Not async: with the flag off the layout renders exactly as it did without the demo.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return isPublicDemoRequested() ? <PublicDemoDocument>{children}</PublicDemoDocument> : <Document>{children}</Document>;
}
