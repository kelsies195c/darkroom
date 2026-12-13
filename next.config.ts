import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
