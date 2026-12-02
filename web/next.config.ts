import type { NextConfig } from "next";
import { getApiOrigin } from "./src/lib/api/origin";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(process.env.VERCEL === "1" ? {} : { output: "standalone" as const }),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.googleusercontent.com",
      },
    ],
  },
  async headers() {
    const revision = process.env.VERCEL_GIT_COMMIT_SHA;
    const deployment = process.env.VERCEL_URL;
    const releaseHeaders = revision && /^[a-f0-9]{40}$/.test(revision) &&
      deployment && /^[a-z0-9-]+\.vercel\.app$/.test(deployment)
      ? [{
          source: "/",
          headers: [
            { key: "X-App-Revision", value: revision },
            { key: "X-App-Deployment", value: deployment },
          ],
        }]
      : [];
    return [
      ...releaseHeaders,
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Vercel-CDN-Cache-Control", value: "no-store" },
          { key: "x-vercel-enable-rewrite-caching", value: "0" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        // Keep browser API calls on the same origin, including auth cookies.
        source: "/api/:path*",
        destination: `${getApiOrigin()}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
