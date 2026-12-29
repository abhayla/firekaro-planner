/**
 * The pages a signed-out visitor can open AND a search engine may list. One entry here makes a
 * route public (router/public-routes.ts), puts it in sitemap.xml, emits its own indexable HTML file
 * at build (vite.config.ts) and counts its visits. Everything else is served by index.html, which
 * stays `noindex` — so a new screen is private until it is added here.
 *
 * The route itself still has to exist in router/index.ts under the same `name`, without
 * `meta.layout`. Keep this module import-free: the build, the server and the app all load it.
 */
export const SITE_ORIGIN = "https://firekaro.com";

export interface PublicPage {
  /** Route name in router/index.ts; also the `page` key in the visit counts. */
  name: string;
  path: string;
  /** Plain text for <title>, shown in search results. */
  title: string;
  /** Plain text for the meta description. */
  description: string;
  /** Link text for a free tool; a page with a label is offered on the sign-in screen. */
  label?: string;
}

export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    name: "quick",
    label: "Get your FIRE number",
    path: "/quick",
    title: "Your FIRE number in ten questions (India) · FireKaro",
    description:
      "Answer ten questions about your age, spending and savings and see an estimate of when you can stop working, using Indian tax and inflation assumptions.",
  },
  {
    name: "disclaimer",
    path: "/disclaimer",
    title: "Disclaimer · FireKaro",
    description: "FireKaro gives calculations and education, not personal financial advice.",
  },
  {
    name: "privacy",
    path: "/privacy",
    title: "Privacy · FireKaro",
    description: "What FireKaro collects, where it is stored and who receives it.",
  },
  {
    name: "q-enough",
    label: "Is my money enough to retire?",
    path: "/questions/enough-to-retire",
    title: "Is my money enough to retire? (India) · FireKaro",
    description:
      "Enter what you spend and what you have, and check whether you could stop working today on stated Indian assumptions.",
  },
  {
    name: "q-withdrawal",
    label: "How much can I withdraw each month?",
    path: "/questions/monthly-withdrawal",
    title: "Monthly withdrawal after tax and inflation (India) · FireKaro",
    description:
      "See what you could draw each month from your retirement money after Indian tax, and what inflation does to that amount.",
  },
  {
    name: "q-four-percent",
    label: "Is 4% safe if I retire at 40?",
    path: "/questions/4-percent-rule-at-40",
    title: "Is the 4% rule safe if I retire at 40 in India? · FireKaro",
    description:
      "Test a 4% withdrawal rate over 50 years, in steady markets and after a bad start.",
  },
];

/** The pages that answer a question without an account, in display order. */
export const FREE_TOOLS = PUBLIC_PAGES.filter((p): p is PublicPage & { label: string } => !!p.label);

export function findPublicPage(name: unknown): PublicPage | undefined {
  return PUBLIC_PAGES.find((p) => p.name === name);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Replace exactly one tag in the built shell; a shell that no longer matches fails the build. */
function replaceTag(html: string, pattern: RegExp, replacement: string): string {
  if (!pattern.test(html)) throw new Error(`public-pages: index.html has no tag matching ${pattern}`);
  return html.replace(pattern, () => replacement);
}

/**
 * The address search engines should keep. With a trailing slash because that is what nginx serves
 * for a directory's index.html: `/privacy` answers with a redirect to `/privacy/`.
 */
export function pageUrl(page: PublicPage): string {
  return `${SITE_ORIGIN}${page.path}/`;
}

/** The indexable HTML file for one public page, made from the built (noindex) index.html. */
export function pageHtml(shell: string, page: PublicPage): string {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const url = pageUrl(page);
  let html = shell;
  html = replaceTag(html, /<meta name="robots"[^>]*>/, `<link rel="canonical" href="${url}" />`);
  html = replaceTag(html, /<meta name="description"[^>]*>/, `<meta name="description" content="${description}" />`);
  html = replaceTag(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title}" />`);
  html = replaceTag(
    html,
    /<meta property="og:description"[^>]*>/,
    `<meta property="og:description" content="${description}" />\n    <meta property="og:url" content="${url}" />`,
  );
  return replaceTag(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
}

export function sitemapXml(pages: readonly PublicPage[] = PUBLIC_PAGES): string {
  const urls = pages.map((p) => `  <url><loc>${pageUrl(p)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
