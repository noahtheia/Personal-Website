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
        // Macro pages folded into Signals, sent to the click-in that now holds their content: what markets
        // price, the per-asset record, and the nearest past spells (which replaced "What happened next").
        source: "/analytics/macro/markets",
        destination: "/analytics/macro/signals/pricing",
        permanent: false,
      },
      {
        source: "/analytics/macro/track-record",
        destination: "/analytics/macro/signals/assets",
        permanent: false,
      },
      {
        source: "/analytics/macro/analogs",
        destination: "/analytics/macro/signals/regime",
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
