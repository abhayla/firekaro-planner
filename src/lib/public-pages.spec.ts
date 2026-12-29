import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { PUBLIC_PAGES, FREE_TOOLS, pageHtml, sitemapXml } from "./public-pages";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const shell = read("../../index.html");
const router = read("../router/index.ts");

describe("public pages — what a search engine may list", () => {
  it("keeps every other screen noindex: the shared shell says so", () => {
    expect(shell).toContain('<meta name="robots" content="noindex, nofollow" />');
  });

  it.each(PUBLIC_PAGES)("$name gets its own indexable HTML with title and canonical", (page) => {
    const html = pageHtml(shell, page);
    expect(html).not.toContain("noindex");
    expect(html).toContain(`<link rel="canonical" href="https://firekaro.com${page.path}/" />`);
    expect(html).toContain("<title>");
    expect(html).not.toContain("<title>FireKaro · Plan your path to FIRE</title>");
  });

  it("offers the quick tool first, then the three questions, on the sign-in screen", () => {
    expect(FREE_TOOLS.map((p) => p.name)).toEqual(["quick", "q-enough", "q-withdrawal", "q-four-percent"]);
  });

  it.each(PUBLIC_PAGES)("$name has a route with the same name and path", (page) => {
    expect(router).toContain(`path: "${page.path}", name: "${page.name}"`);
  });

  it("lists exactly the public pages in the sitemap", () => {
    const locs = [...sitemapXml().matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(PUBLIC_PAGES.map((p) => `https://firekaro.com${p.path}/`));
  });

  it("escapes page text and fails loudly if the shell loses a tag", () => {
    const page = { name: "x", path: "/x", title: 'A "B" <C> $&', description: "d" };
    expect(pageHtml(shell, page)).toContain("<title>A &quot;B&quot; &lt;C&gt; $&amp;</title>");
    expect(() => pageHtml("<html></html>", page)).toThrow();
  });
});
