import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Constrain Turbopack's heap so the dev compile GCs instead of tripping
  // the container's 4 GB OOM killer (sandbox has no swap).
  experimental: {
    turbo: {
      memoryLimit: 2048,
    },
  },
};

export default nextConfig;
