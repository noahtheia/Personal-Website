// Single source of truth for site-wide naming, copy, navigation, and links.
// Update these values to rebrand the site or add a page to the header.

export const site = {
  // Wordmark — header, browser tab, and the page-title template.
  brand: "Noah Goldberg",

  author: "Noah Goldberg",

  role: "Investment analyst",

  description:
    "Investment analyst at Theia Investments, a crypto fund. Essays on markets and macro.",

  shortBio:
    "I'm an investment analyst at Theia Investments, a crypto fund. I write essays on markets and macro, published as TraderNoah.",

  email: "hello@example.com",

  socials: [
    { label: "Substack", href: "https://tradernoah.substack.com" },
    { label: "X", href: "https://x.com/TraderNoah" },
    { label: "LinkedIn", href: "https://www.linkedin.com/in/noahgoldbergiu/" },
  ],

  // Publication behind https://substack.com/@tradernoah
  substack: {
    publication: "TraderNoah",
    url: "https://tradernoah.substack.com",
    feedUrl: "https://tradernoah.substack.com/feed",
    subscribeUrl: "https://tradernoah.substack.com/subscribe",
    profileUrl: "https://substack.com/@tradernoah",
  },

  nav: [
    { href: "/writing", label: "Writing" },
    { href: "/targets", label: "Targets" },
    { href: "/analytics", label: "Analytics" },
  ],

  url:
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "http://localhost:3000",
} as const;
