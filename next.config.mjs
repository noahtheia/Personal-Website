/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      {
        // Retired analytics sub-pages. The section is a placeholder until it is rebuilt.
        source: "/analytics/:section/:path*",
        destination: "/analytics",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
