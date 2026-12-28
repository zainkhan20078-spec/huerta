import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

/**
 * Archivo (OFL, Omnibus-Type), one family with two voices through its width axis: normal for the
 * interface, 75 % for prices, the weight and totals (`cartel` in globals.css). next/font downloads
 * it from Google Fonts at build time and serves it from this app: the browser never talks to Google.
 */
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

/** The public demo is shared as a link. "require": the build of a real shop leaves it out (src/lib/public-demo/config.ts). */
const linkPreview: Metadata =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  process.env.PUBLIC_DEMO === "1" ? (require("@/lib/public-demo/preview") as typeof import("@/lib/public-demo/preview")).LINK_PREVIEW : {};

export const metadata: Metadata = {
  title: {
    default: "Huerta",
    template: "%s · Huerta",
  },
  description: "TPV y gestión de stock para 3 fruterías",
  robots: { index: false, follow: false },
  ...linkPreview,
};

// Every screen stays zoomable, the till included (WCAG 1.4.4); `touch-action: manipulation`
// (globals.css) already stops double-tap zoom.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f5",
};

function Document({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${archivo.variable} h-full`}>
      <body className="min-h-full bg-canvas text-ink antialiased">
        {children}
      </body>
    </html>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  if (process.env.PUBLIC_DEMO === "1") {
    // "require": the build of a real shop then leaves the demo out (src/lib/public-demo/config.ts).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DemoShell } = require("@/components/demo/DemoShell") as typeof import("@/components/demo/DemoShell");
    return (
      <Document>
        <DemoShell>{children}</DemoShell>
      </Document>
    );
  }
  return <Document>{children}</Document>;
}
