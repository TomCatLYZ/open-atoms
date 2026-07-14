import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source directly (no build step), so
  // Next.js needs to transpile them as part of the app build.
  transpilePackages: ["@atoms/db", "@atoms/shared"],
};

export default nextConfig;
