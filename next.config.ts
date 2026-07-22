import type { NextConfig } from "next";

/**
 * Deployed to GitHub Pages as a project site at
 * https://ivan-chaos.github.io/planetar-fe/, which means all routes and assets
 * must be served from the "/planetar-fe" sub-path. GitHub Pages only serves
 * static files, so the app is exported to plain HTML/JS ("output: export").
 *
 * The base path is only applied to production builds so local `next dev` still
 * runs at http://localhost:3000 without the prefix.
 */
const isProd = process.env.NODE_ENV === "production";
const basePath = isProd ? "/planetar-fe" : "";

const nextConfig: NextConfig = {
  reactCompiler: true,
  output: "export", // emit a fully static site into ./out
  basePath, // serve under /planetar-fe on GitHub Pages
  images: { unoptimized: true }, // next/image can't use the optimizer on a static host
  trailingSlash: true, // emit route/index.html so Pages resolves directories cleanly
};

export default nextConfig;
