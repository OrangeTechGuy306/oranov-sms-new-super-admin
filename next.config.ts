import path from "node:path";
import type { NextConfig } from "next";
import { buildPlatformApiRewrites } from "./lib/config/proxy";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return buildPlatformApiRewrites(process.env.PLATFORM_API_PROXY_TARGET);
  },
  turbopack: {
    root: path.resolve(__dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
