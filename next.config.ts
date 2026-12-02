import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Caddy comprimeert al; zo blijft de chat met Hermes (stroom per regel) direct zichtbaar
  compress: false,
  serverExternalPackages: ["node-ical", "pdfjs-dist"],
  // Geld privé leest PDF's met pdfjs; de worker laadt hij zelf in, dus de tracering ziet hem niet
  outputFileTracingIncludes: { "/api/hb/**": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"] },
  experimental: {
    // Bijlagen (1 december): tot 48 MB per keer opslaan (zie ATTACHMENT_MAX_TOTAL), plus ruimte voor de formulierkoppen.
    // proxy.ts buffert de body ook; zonder deze grens zou hij bij 10 MB stil afkappen.
    serverActions: { bodySizeLimit: "50mb" },
    proxyClientMaxBodySize: "50mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
