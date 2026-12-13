import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [{ protocol: "https", hostname: "images.asos-media.com", port: "", pathname: "/products/**" }],
    qualities: [75],
    maximumRedirects: 0,
  },
  serverExternalPackages: ["@crawlee/cheerio", "@crawlee/core", "@crawlee/playwright", "playwright"],
};

export default nextConfig;
