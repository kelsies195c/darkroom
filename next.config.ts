import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // a second build next to a running one (local runs only)
  distDir: process.env.DARKROOM_DIST || ".next",
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  // cross-origin isolation lets the on-device models use several CPU threads (SharedArrayBuffer); "credentialless"
  // keeps cross-origin downloads (the model weights) working without extra headers on their side
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
        ],
      },
    ];
  },
};

export default config;
