// Saves the words and figures every real screen shows for the sample family, so the mockup
// repeats the app's own figures. Run with the demo app on :5175: node src/trial/mockup/grab.cjs
const { chromium } = require("playwright");
const { writeFileSync } = require("node:fs");
const base = process.env.APP_URL ?? "http://localhost:5175";
const routes = {
  income: "/income/overview", salary: "/income/salary", business: "/income/business", other: "/income/other-sources",
  tax: "/tax-planning", spending: "/expenses/overview", recurring: "/expenses/recurring", investments: "/investments/overview",
  holdings: "/investments/holdings", loans: "/liabilities/overview", loanlist: "/liabilities/loans", cover: "/insurance/overview",
  policies: "/insurance/policies", estate: "/estate-planning", score: "/financial-health", cashflow: "/financial-health/cash-flow",
  banking: "/financial-health/banking", emergency: "/financial-health/emergency-fund", reports: "/financial-health/reports",
  whatif: "/fire-goals/what-if", drawdown: "/fire-goals/drawdown", stress: "/fire-goals/stress-test", profile: "/profile",
  glossary: "/glossary",
};
(async () => {
  const local = "/opt/pw-browsers/chromium";
  const browser = await chromium.launch(require("node:fs").existsSync(local) ? { executablePath: local } : {});
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base + "/");
  await page.getByRole("button", { name: /sample/i }).first().click();
  await page.waitForURL(/dashboard/);
  const out = {};
  for (const [id, path] of Object.entries(routes)) {
    await page.goto(base + path);
    await page.locator("main").getByRole("heading").first().waitFor();
    await page.waitForTimeout(3000);
    const text = await page.locator("main").last().innerText();
    // Typed boxes are not part of the page text; keep the two the mockup prints.
    const boxes = id === "spending" || id === "whatif" ? await page.locator("main input[type=number], main input[inputmode=numeric], main input[inputmode=decimal]").evaluateAll((els) => els.map((e) => e.value).filter(Boolean)) : [];
    if (boxes.length) out[`${id}Boxes`] = boxes;
    out[id] = text.split(/[\n\t]+/).map((s) => s.trim()).filter(Boolean);
    if (id === "glossary") out[id] = out[id].slice(0, 60);
    if (out[id].length < 5) throw new Error(`${id}: nothing on screen`);
  }
  writeFileSync("src/trial/mockup/app-text.json", JSON.stringify(out));
  await browser.close();
  console.log(Object.keys(out).length, "screens read");
})();
