import type { NextConfig } from "next";
import { demoImageSlugs } from "./src/lib/public-demo/image-files";

/**
 * Cache Components / Partial Prefetching are intentionally OFF: every screen in
 * this app (POS, admin, API) is per-request, session-gated and realtime, so the
 * classic dynamic rendering model is the right fit and avoids prerender
 * "uncached data outside <Suspense>" failures on cookie reads.
 */

/**
 * The one Supabase project of this deployment: NEXT_PUBLIC_SUPABASE_URL as it is when this
 * file loads (at build time on Vercel). null when unset or invalid, e.g. in the CI build.
 */
const supabaseUrl = ((): URL | null => {
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
    return raw ? new URL(raw) : null;
  } catch {
    return null;
  }
})();

const isDev = process.env.NODE_ENV === "development";

/** wss://<host> for an https project (ws://<host> for a local http one): the Realtime websocket. */
function websocketOrigin(url: URL): string {
  return `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
}

/**
 * Content-Security-Policy, the "Without Nonces" variant of
 * node_modules/next/dist/docs/app/guides/content-security-policy.md: Next's inline bootstrap
 * scripts need 'unsafe-inline' unless the proxy stamps a nonce on every page.
 *
 * The browser only talks to this origin and to the Supabase project (product photos and
 * signed scan URLs over https, Realtime over wss). Development adds 'unsafe-eval', which
 * React uses there to rebuild server error stacks.
 *
 * It is sent as Report-Only: a violation is printed in the browser console
 * ("[Report Only] Refused to …") and nothing is blocked. docs/OPERATIONS.md §7 explains how to
 * switch to enforcement. frame-ancestors is left out because browsers ignore it in a
 * report-only policy; X-Frame-Options: DENY below already forbids framing.
 */
const CSP_HEADER = "Content-Security-Policy-Report-Only";

function contentSecurityPolicy(): string {
  const supabase = supabaseUrl ? [supabaseUrl.origin] : [];
  const realtime = supabaseUrl ? [websocketOrigin(supabaseUrl)] : [];
  return [
    "default-src 'self'",
    ["script-src 'self' 'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])].join(" "),
    "style-src 'self' 'unsafe-inline'",
    ["img-src 'self' blob: data:", ...supabase].join(" "),
    ["connect-src 'self'", ...supabase, ...realtime].join(" "),
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

const nextConfig: NextConfig = {
  // Public demo only (docs/PUBLIC_DEMO.md): which product pictures were built into this deployment.
  ...(process.env.PUBLIC_DEMO === "1" ? { env: { DEMO_PRODUCT_IMAGES: demoImageSlugs().join(",") } } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["sharp", "@electric-sql/pglite"],
  // The demo backend's route ships in production (it answers 404 there), so keep PGlite
  // (a ~27 MB devDependency it loads only in demo mode) out of that function's file trace.
  // "**/" also covers the .next/node_modules link Turbopack makes for external packages.
  // CI checks the built trace (.github/workflows/ci.yml).
  outputFileTracingExcludes: {
    "/api/demo-supabase/**": ["**/node_modules/@electric-sql/**"],
  },
  experimental: {
    serverActions: {
      // Manual-item and publish payloads are small JSON; images never go through actions.
      bodySizeLimit: "1mb",
    },
  },
  images: {
    // /_next/image is public, so only OUR project's public product-images bucket is allowed
    // (a *.supabase.co wildcard would make this deployment a free image proxy for any project).
    // A plain-http project (local Supabase, the demo backend) gets no pattern: its photos render unoptimized.
    // Keep in sync with isOptimizableProductImage (src/lib/images.ts); tests/auth/image-allowlist.test.ts checks it.
    remotePatterns:
      supabaseUrl?.protocol === "https:"
        ? [
            {
              protocol: "https",
              hostname: supabaseUrl.hostname,
              port: supabaseUrl.port,
              pathname: "/storage/v1/object/public/product-images/**",
              search: "",
            },
          ]
        : [],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // Web Serial is needed by the POS scale; camera by the unloading screen.
          { key: "Permissions-Policy", value: "serial=(self), camera=(self), microphone=(), geolocation=()" },
          { key: CSP_HEADER, value: contentSecurityPolicy() },
        ],
      },
    ];
  },
};

export default nextConfig;
