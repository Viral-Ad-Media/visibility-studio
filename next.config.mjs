/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Docker build (see Dockerfile) sets NEXT_OUTPUT=standalone to get a
  // self-contained server.js + minimal node_modules. Left unset everywhere
  // else, so Vercel and `npm run build` behave exactly as before.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  env: {
    // The sign-up bot check (lib/bot-check.ts) only works on Vercel. Written
    // into the browser and server code at build time, so the two always agree
    // on whether it is on. Empty in the Docker build and in `npm run build`.
    BOT_CHECK: process.env.VERCEL ? "on" : "",
  },
  experimental: {
    // `next dev` only. On a drive where macOS keeps a "._" file beside every
    // file (exFAT, FAT), Turbopack cannot reopen its saved dev cache and the
    // second start fails with "Failed to open database". Without the cache
    // each start compiles from scratch. Production builds are not affected.
    turbopackFileSystemCacheForDev: false,
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          { key: "Service-Worker-Allowed", value: "/" },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
