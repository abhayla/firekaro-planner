// The screens that are only drawn for the mockup. Every word and figure marked as coming from the
// app is read from app-text.json (see grab.cjs); nothing here works anything out.
import text from "./app-text.json";
import { money } from "../format";

const T = text as Record<string, string[]>;

function at(screen: string, label: string | RegExp, from = 0): number {
  const i = T[screen].findIndex((s, n) => n >= from && (typeof label === "string" ? s === label : label.test(s)));
  if (i < 0) throw new Error(`mockup: "${label}" is not on the ${screen} screen any more`);
  return i;
}
/** The line that follows a label. */
const v = (screen: string, label: string | RegExp, ahead = 1) => T[screen][at(screen, label) + ahead];
/** The line itself. */
const line = (screen: string, label: string | RegExp) => T[screen][at(screen, label)];
/** Each named item with the figure that follows it. */
const pairs = (screen: string, names: string[], after: string | RegExp = /./) => {
  const from = at(screen, after);
  return names.map((name) => ({ name, value: T[screen][at(screen, name, from) + 1] }));
};

export type Row = { name: string; value?: string; note?: string; edit?: string[] };
export type Screen = {
  id: string;
  group: string;
  title: string;
  label?: string;
  big?: string;
  says?: string;
  bars?: { name: string; value: string }[];
  rows?: Row[];
  rowsTitle?: string;
  more?: { title: string; rows?: Row[]; words?: string[] }[];
  /** Not the made-up family: shows the person's own plan, or is the same for everyone. */
  own?: boolean;
  action?: { name: string; fields: string[] };
};

/** The first matching line after another one, on the stress test screen. */
const line2 = (match: RegExp, after: string) => T.stress[at("stress", match, at("stress", after))];

/** A figure typed into a box on the real screen. */
const box = (screen: "spending" | "whatif", i: number) => money(Number(T[`${screen}Boxes`][i].replace(/,/g, "")));
/** The figure after the line naming who owns a holding. */
const owned = (start: string) => v("holdings", new RegExp(`^${start}`));

const holding = ["Value", "Monthly investing", "Whose it is"];

export const SCREENS: Screen[] = [
  {
    id: "income", group: "Money in and out", title: "Money coming in",
    label: "A year, before tax", big: v("income", /TOTAL HOUSEHOLD/i), says: "Salary, business and other income together.",
    bars: pairs("income", ["Salary", "Business", "Other sources"], /RANKED/i),
    rowsTitle: "Who and what",
    rows: [
      { name: "Rohit, salary", value: v("salary", "Rohit"), note: "Expected yearly rise 9%, stops work at 47", edit: ["Yearly pay", "Expected yearly rise", "Age to stop"] },
      { name: "Priya, salary", value: v("salary", "Priya"), note: "Expected yearly rise 8%, stops work at 50", edit: ["Yearly pay", "Expected yearly rise", "Age to stop"] },
      { name: "Sharma Consulting", value: v("business", "Sharma Consulting"), note: "Business share", edit: ["Your share of profit", "Kind of business"] },
      { name: "1BHK rental", value: v("other", "1BHK rental"), note: "Rent received", edit: ["Amount", "How often"] },
      { name: "Pvt Ltd dividend", value: v("other", "Pvt Ltd dividend"), edit: ["Amount", "How often"] },
      { name: "Savings + FD interest", value: v("other", "Savings + FD interest"), edit: ["Amount", "How often"] },
    ],
    action: { name: "Add income", fields: ["Kind of income", "Amount", "How often", "Whose it is"] },
  },
  {
    id: "tax", group: "Money in and out", title: "Tax",
    label: "Tax a year", big: v("tax", /TOTAL TAX/i), says: line("tax", /on the New regime$|on the Old regime$/).replace(/^Save (.+) on the (.+)$/, "$2 costs $1 less."),
    bars: pairs("tax", ["Old regime", "New regime"], /REGIME COMPARISON/i),
    more: [
      { title: "What is taxed", rows: pairs("tax", ["Salary — Rohit", "Salary — Priya", "Business — Sharma Consulting (PvtLtd)", "Rental — 1BHK rental"], "Income consolidation") },
      { title: "Deductions (old regime only)", rows: pairs("tax", ["80C", "80CCD(1B) · NPS", "80D · Health", "Sec 24 · Home-loan interest", "Total deductions"], /Deductions & regime/i) },
    ],
    action: { name: "Change tax choices", fields: ["Tax year", "Regime: automatic, old or new", "Deductions"] },
  },
  {
    id: "spending", group: "Money in and out", title: "Money going out",
    label: "A month", big: v("spending", "TOTAL MONTHLY BURN").replace("/mo", ""), says: `${v("spending", "ANNUAL BURN").replace("/yr", "")} a year, regular bills included.`,
    rowsTitle: "What makes it up",
    rows: [{ name: "Everyday spending", value: `${box("spending", 0)}/mo`, edit: ["Average a month"] }, ...["Rent", "Society maintenance", "Property tax", "Parents support (Rohit's parents)"].map((name) => ({ name, value: v("recurring", name, 2), edit: ["Amount", "How often", "Ends in (year)"] }))],
    more: [{ title: "Added for you from loans and insurance", rows: ["EMI — SBI Home Loan", "Health insurance — Star Health Family Floater", "Life insurance — HDFC Click2Protect (term)", "Life insurance — ICICI iProtect Smart (term)", "Vehicle insurance — HDFC Ergo Comprehensive"].map((name) => ({ name, value: v("recurring", name, 3) })) }],
    action: { name: "Add a bill", fields: ["Name", "Amount", "How often", "Ends in (year)"] },
  },
  {
    id: "flow", group: "Money in and out", title: "Where the money goes",
    label: "Left over a year", big: v("cashflow", /ANNUAL SURPLUS/i), says: "After tax and spending.",
    bars: pairs("cashflow", ["ANNUAL INCOME", "ANNUAL TAX", "ANNUAL EXPENSES", "ANNUAL SURPLUS"]).map((p, i) => ({ ...p, name: ["Comes in", "Tax", "Spent", "Left over"][i] })),
  },
  {
    id: "investments", group: "What you have and owe", title: "Investments",
    label: "Usable for retirement", big: v("investments", /USABLE FOR RETIREMENT/i), says: line("investments", /^All you own: /).replace("All you own", "All they own").replace("your home", "their home").replace("your ₹", "the ₹"),
    bars: pairs("investments", ["Equity", "Debt", "Real Estate", "Gold"], /ALLOCATION/i).map((p, i) => ({ ...p, name: ["Shares", "Deposits and funds", "Property", "Gold"][i] })),
    rowsTitle: "Holdings",
    rows: [{ name: "Home, Whitefield", value: owned("Owner: Joint"), edit: holding }, { name: "Rohit's provident fund", value: owned("Owner: Rohit · \\+₹25"), edit: holding }, { name: "Priya's provident fund", value: owned("Owner: Priya · \\+₹18"), edit: holding }, ...["My equity portfolio", "SIP basket", "Priya's equity SIPs", "PPF account", "Family gold", "Emergency fund FD", "NPS Tier-I", "Company ESOPs"].map((name) => ({ name, value: v("holdings", name, 2), edit: holding }))],
    more: [{ title: "Is the mix right?", words: [line("investments", /aligned/)] }],
    action: { name: "Add a holding", fields: ["Type", ...holding] },
  },
  {
    id: "loans", group: "What you have and owe", title: "Loans",
    label: "Still to pay", big: v("loans", /TOTAL OUTSTANDING/i), says: `${v("loans", /^MONTHLY EMI$/i).replace("/mo", "")} a month in EMI. The last loan ends in ${v("loans", /NEXT-ENDING/i)}.`,
    rows: [{ name: "SBI Home Loan", value: v("loans", /TOTAL OUTSTANDING/i), note: line("loanlist", /^EMI /), edit: ["Still to pay", "EMI", "Interest rate", "Whose it is"] }],
    action: { name: "Add a loan", fields: ["Name", "Type", "Still to pay", "EMI", "Interest rate"] },
  },
  {
    id: "safety", group: "Safety", title: "Money for emergencies",
    label: "Spending your savings could pay", big: `${v("emergency", /^COVERAGE$/i)} months`, says: `Add ${line("emergency", /^Add ₹/).match(/₹[\d.]+ ?(Cr|L|K)?/)![0]} to savings or deposits to cover six months.`,
    bars: [{ name: "You have", value: v("emergency", "Savings and deposits (FD + Cash)") }, { name: "Six months", value: v("emergency", "Target corpus (6 months)") }],
    rowsTitle: "Money you can reach in days",
    rows: [{ name: "Emergency fund FD", value: v("banking", "Emergency fund FD", 2), edit: holding }],
  },
  {
    id: "cover", group: "Safety", title: "Insurance",
    label: "Life cover", big: v("cover", /^LIFE$/i), says: `Both earners together. Guide: ${v("cover", /vs 10× salary/).split("/").pop()!.trim()}, ten times salary.`,
    bars: [{ name: "Health cover", value: v("cover", /^HEALTH$/i) }, { name: "Guide for a family", value: "₹5.00 L" }],
    rowsTitle: "Policies",
    rows: ["Star Health Family Floater", "HDFC Click2Protect (term)", "ICICI iProtect Smart (term)", "HDFC Ergo Comprehensive"].map((name) => ({ name, value: v("policies", name, 2), note: v("policies", name, 1), edit: ["Cover amount", "Premium", "Who is covered"] })),
    action: { name: "Add a policy", fields: ["Type", "Company", "Cover amount", "Premium", "Who is covered"] },
  },
  {
    id: "estate", group: "Safety", title: "Will and nominees",
    label: "Done", big: v("estate", /^COMPLETION$/i), says: "Tick each one when it is done, so your family can get your money.",
    rows: ["Will", "Nominees on every account", "Power of Attorney", "Either-or-survivor joint accounts", "Digital estate inventory", "HUF Karta succession", "Term life — nominee bypass"].map((name) => ({ name, value: "Not done", edit: ["Done", "Notes"] })),
  },
  {
    id: "score", group: "Checks", title: "Health score",
    label: "Out of 100", big: v("score", /FREEDOM SCORE/i), says: line("score", /^Good foundation|Focus on/),
    bars: [["Saving", "SAVINGS RATE"], ["Loans against income", "DEBT-TO-INCOME"], ["Emergency money", "EMERGENCY FUND"], ["Progress to stopping", "FIRE PROGRESS"], ["Insurance", "Insurance adequacy"]].map(([name, n]) => {
      const i = at("score", new RegExp(`^${n}$`, "i"));
      // Shown as "25", "/ 25" near the top and as "15 / 15" in the full list.
      const got = at("score", /^\d+( \/ \d+)?$/, i);
      const [have, of] = T.score[got].includes("/") ? T.score[got].split("/") : [T.score[got], T.score[got + 1]];
      return { name, value: `${have.trim()} of ${of.replace(/\D/g, "")}` };
    }),
  },
  {
    id: "after", group: "Checks", title: "After stopping",
    label: "Does the money last?", says: line("drawdown", /^(No|Yes)\b/),
    more: [
      { title: "What would change it", words: [line("drawdown", /^Spending ₹|would make it last/), line("drawdown", /^After a bad start/)] },
      { title: "How much to take out each year", words: [line("drawdown", /^Withdraw ₹/)] },
    ],
  },
  {
    id: "stress", group: "Checks", title: "Bad times",
    label: "Bad events the plan holds up to", big: v("stress", /^PASSED$/i), says: "Holds up means the bad event adds five years or less.",
    rows: [
      ["Shares fall 30% early on", "30% market correction in first 3 years"],
      ["Prices rise much faster", "High inflation period (CPI 9-10%)"],
      ["A big medical cost", "Major healthcare event"],
      ["Parents need care at home", "Parents needing in-home care"],
      ["No job for a year", "Primary earner job loss for 12 months"],
      ["Children study abroad", "Children's overseas higher-ed"],
      ["Living 10 years longer", "Living 10 years longer"],
      ["Taking out only 3% a year", "SWR drops to 3% (very conservative)"],
      ["Shares earn less for ever", "Permanent 25% equity haircut"],
      ["Rupee falls 30%", "INR depreciation 30% over horizon"],
    ].map(([name, theirs]) => {
      const later = line2(/^(\+[\d.]+y|—)$/, theirs);
      return { name, value: later === "—" ? "Never gets there" : `${later.slice(1, -1)} years later` };
    }),
  },
  {
    id: "whatif", group: "Checks", title: "What if",
    label: "They could stop in", big: v("whatif", /^FIRE date$/i), says: "Change a figure to see the year change.",
    rows: [
      { name: "Spending a year", value: box("whatif", 0), edit: ["Spending a year"] }, { name: "Saved each month", value: box("whatif", 1), edit: ["Saved each month"] },
      { name: "Expected return", value: line("whatif", /^Expected return: /).split(": ")[1], edit: ["Expected return"] },
      { name: "Prices rise", value: line("whatif", /^Inflation: /).split(": ")[1], edit: ["Prices rise"] },
      { name: "One-time money", value: "₹0", edit: ["Amount"] },
    ],
    action: { name: "Save this case", fields: ["Name for this case"] },
  },
  {
    id: "report", group: "Checks", title: "One-page report",
    label: "Needed to stop at 47, today's money", big: v("reports", /^FIRE number to stop at/), says: "One page you can print.",
    rows: pairs("reports", ["Years to FIRE", "Annual income", "Annual tax", "Annual expenses", "Savings rate", "All you own", "Total liabilities", "Net worth"]).map((p, i) => ({ ...p, name: ["Years until you can stop", "Comes in a year", "Tax a year", "Spent a year", "Share you save", "All you own", "Loans", "All you own, less loans"][i] })),
    action: { name: "Print", fields: [] },
  },
  {
    id: "family", group: "You and settings", title: "The family",
    label: "People in the plan", big: v("profile", /^MEMBERS$/i), says: "Two earning adults and two children.",
    rows: ["Rohit", "Priya", "Aarav", "Meera"].map((name) => ({ name, edit: ["Name", "Date of birth", "City", "Health"] })),
    action: { name: "Add a person", fields: ["Name", "Date of birth", "Earning or dependent"] },
  },
  {
    id: "assumptions", group: "You and settings", title: "What we assume", own: true,
    says: "Every figure starts with a default and you can change it.",
  },
  {
    id: "words", group: "You and settings", title: "Money words", own: true,
    says: "Search any word used in the app.",
    more: [
      { title: "EMI", words: ["The fixed amount you pay every month on a loan."] },
      { title: "SIP", words: ["A fixed amount you invest in a mutual fund every month."] },
      { title: "PF", words: ["Provident fund: savings cut from your pay, with your employer adding to it."] },
      { title: "NPS", words: ["A government pension savings scheme. Part of it must be taken as a monthly pension."] },
      { title: "Why prices differ", words: ["Different costs rise at different speeds, so each is counted at its own rate."] },
    ],
    action: { name: "Search", fields: ["Word"] },
  },
];

export const GROUPS = [...new Set(SCREENS.map((s) => s.group))];
