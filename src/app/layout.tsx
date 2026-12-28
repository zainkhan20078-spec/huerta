import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import { after, connection } from "next/server";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { demoStatus } from "@/components/demo/demo-status";
import { isPublicDemoRequested } from "@/lib/public-demo/config";
import { runDemoCatchUp } from "@/lib/public-demo/simulate";
import "./globals.css";

/**
 * Archivo (OFL, Omnibus-Type), one family with two voices through its width axis: normal for the
 * interface, 75 % for prices, the weight and totals (`cartel` in globals.css). next/font downloads
 * it from Google Fonts at build time and serves it from this app: the browser never talks to Google.
 */
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
  title: {
    default: "Huerta",
    template: "%s · Huerta",
  },
  description: "TPV y gestión de stock para 3 fruterías",
  robots: { index: false, follow: false },
};

// Every screen stays zoomable, the till included (WCAG 1.4.4); `touch-action: manipulation`
// (globals.css) already stops double-tap zoom.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f5",
};

function Document({ banner, children }: Readonly<{ banner?: React.ReactNode; children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${archivo.variable} h-full`}>
      <body className="min-h-full bg-canvas text-ink antialiased">
        {banner}
        {children}
      </body>
    </html>
  );
}

/**
 * Reached with PUBLIC_DEMO=1 only. The simulation also needs the database's mark; the banner
 * also shows while the database is waking up, so the demo never looks like a real shop.
 */
async function PublicDemoDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const status = await demoStatus();
  // Catch the fake trade up after the response: the visitor never waits for it.
  if (status === "demo") after(() => runDemoCatchUp());
  return <Document banner={status !== "real" && <DemoBanner />}>{children}</Document>;
}

// Not async: with the flag off the layout renders exactly as it did without the demo.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return isPublicDemoRequested() ? <PublicDemoDocument>{children}</PublicDemoDocument> : <Document>{children}</Document>;
}
