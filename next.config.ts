import type { NextConfig } from "next";
import { configErrorMessage, supabaseConfigProblems } from "./src/lib/supabase-config-check";

// At build time too: NEXT_PUBLIC_* values are baked into this build, so a bad
// one is worth seeing in the build log, before it's deployed.
{
  const msg = configErrorMessage(supabaseConfigProblems(), "build");
  if (msg) console.error(msg);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // This is important for MDXEditor to work properly
  // @justnoted/core and @justnoted/editor-web ship TypeScript source (no build step), so Next compiles them.
  transpilePackages: ["@mdxeditor/editor", "@justnoted/core", "@justnoted/editor-web"],
  // If you have webpack configuration, merge with this:
  turbopack: {},
  typescript: {
    // Enforce type-checking on build. This previously hid a runtime crash
    // (a missing import) plus several type errors — keep it on.
    ignoreBuildErrors: false,
  },
  eslint: {
    // No ESLint config is set up in this project yet, so linting during build
    // would fail/hang. Left disabled until a config is added (follow-up), at
    // which point flip this to false.
    ignoreDuringBuilds: true,
  },
  experimental: {
    // Avatar/cover uploads post the image through a server action. Images are
    // downscaled/compressed client-side first (see utils/image/compress), so
    // this is just a safety net for GIFs / compression fallbacks.
    serverActions: {
      bodySizeLimit: "8mb",
    },
  },
};

export default nextConfig;
