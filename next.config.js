/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  images: { unoptimized: true },
  // No API routes — pure static export
};

module.exports = nextConfig;
