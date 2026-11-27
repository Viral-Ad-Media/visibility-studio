/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Docker build (see Dockerfile) sets NEXT_OUTPUT=standalone to get a
  // self-contained server.js + minimal node_modules. Left unset everywhere
  // else, so Vercel and `npm run build` behave exactly as before.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [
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
