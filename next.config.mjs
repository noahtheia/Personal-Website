/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      {
        // /analytics has no page of its own; open the first sidebar section.
        source: "/analytics",
        destination: "/analytics/macro",
        permanent: false,
      },
      {
        // Macro pages folded into Signals, and the retired "What happened next".
        source: "/analytics/macro/:page(markets|track-record|analogs)",
        destination: "/analytics/macro/signals",
        permanent: false,
      },
      {
        // Retired analytics sub-pages from the earlier version of the section.
        source: "/analytics/:section(public-farmland|exchanges|regression-analysis|trends)/:path*",
        destination: "/analytics/macro",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
