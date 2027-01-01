/**
 * Every figure the question pages lean on, with where it comes from and when.
 * Values are read from the planner's own constants so the table cannot drift from the maths.
 * A figure that is our own planning assumption says so; it is never dressed up as a forecast.
 */
import { DEFAULT_PREMIUM_RISE } from "@/lib/health-after-job";
import { DEFAULT_ASSUMPTIONS as A } from "@/types/assumptions";
import { SWR_HORIZON_TABLE } from "@/lib/fire-math";
import { resolveHouseholdInflation } from "@/lib/assumption-math";
import { WITHDRAWAL_GAIN_FRACTION } from "@/lib/withdrawal-tax";
import { LTCG_LISTED_EXEMPTION, LTCG_LISTED_RATE } from "@/lib/esop-tax";
import { DECUMULATION_EARLY_SHOCK, DECUMULATION_SHOCK_YEARS } from "@/lib/decumulation";
import {
  DEFAULT_EXTENDED_FAMILY_CONTINGENCY_PERCENT,
  DEFAULT_HEALTHCARE_CORPUS_RESERVATION_PERCENT,
} from "@/lib/household-defaults";

export interface SourceRow {
  what: string;
  value: string;
  source: string;
  date: string;
  url?: string;
}

const pct = (v: number): string => `${Math.round(v * 10_000) / 100}%`;

const swrTable = [...SWR_HORIZON_TABLE]
  .reverse()
  .map((r) => `${r.minHorizon} years ${pct(r.swr)}`)
  .join(", ");

const OURS = "FireKaro planning assumption, not a forecast or a guarantee";

export const SAFE_RATE: SourceRow = {
  what: "Safe yearly withdrawal, by how long the money must last",
  value: `${swrTable}; in a straight line between these`,
  source:
    "FireKaro's points, tested with about half the money in shares on its own returns: lasted in about 9 of 10 simulated futures (somewhat fewer at 50 years), before tax and fees. On lower published returns, plans of 30 years or more would need a lower rate, and so would money kept mostly in deposits: a BasuNivesh simulation found a 4% rate lasted 30 years in 77.7% of runs, 3.5% in 89.9% and 3% in 96.5%",
  date: "Set 31 Dec 2026; simulation published 27 Aug 2025",
  url: "https://www.basunivesh.com/safe-withdrawal-rate-india/",
};

export const RETURNS: SourceRow = {
  what: "Yearly returns before inflation",
  value: `Equity ${pct(A.equityReturn)}, deposits ${pct(A.debtReturn)}, PPF ${pct(A.ppfReturn)}`,
  source: OURS,
  date: "Set 28 May 2026",
};

export const PRICES: SourceRow = {
  what: "Prices rise each year by",
  value: `${pct(A.inflation)}, the same as the planner's drawdown test; returns are before tax and fees`,
  source: OURS,
  date: "Set 27 Aug 2026",
};

export const INFLATION: SourceRow = {
  what: "Inflation",
  value: `General ${pct(A.inflation)}; a retired household's spending ${pct(resolveHouseholdInflation(A))}`,
  source: OURS,
  date: "Set 27 Aug 2026",
};

export const BUFFERS: SourceRow = {
  what: "Money kept aside on top of spending",
  value: `Family emergencies ${pct(DEFAULT_EXTENDED_FAMILY_CONTINGENCY_PERCENT)} of yearly spending; medical shocks ${pct(DEFAULT_HEALTHCARE_CORPUS_RESERVATION_PERCENT)} of today's living part of the amount, grown at medical prices`,
  source: OURS,
  date: "In the planner on 24 Dec 2026",
};

export const HEALTH_COVER: SourceRow = {
  what: "Your own health insurance, once no employer pays it",
  value: `An estimate for one person by age (₹10 lakh cover, or ₹5 lakh when yearly spending is under ₹5 lakh; Maharashtra and Gujarat prices), premiums rising ${pct(DEFAULT_PREMIUM_RISE)} a year at first and easing later, up to your plan-to age`,
  source: "New India Assurance family floater chart; Aon's projected 2027 medical cost rise; the easing is our own assumption",
  date: "Chart read 31 Dec 2026",
  url: "https://telanganatoday.com/medical-costs-in-india-projected-to-rise-10-1pc-in-2027-aon",
};

export const EQUITY_TAX: SourceRow = {
  what: "Tax on long-term equity gains",
  value: `${pct(LTCG_LISTED_RATE)} above ₹${LTCG_LISTED_EXEMPTION.toLocaleString("en-IN")} a year, plus 4% cess`,
  source: "Income-tax Act, 2025, section 198",
  date: "Checked 24 Dec 2026",
  url: "https://www.incometaxindia.gov.in/w/section-198-78",
};

export const SLAB_TAX: SourceRow = {
  what: "Tax on deposit interest",
  value: "New regime slabs for tax year 2026-27; rebate when total income is up to ₹12 lakh, never against equity gains",
  source: "Income-tax Act, 2025, sections 202 and 156 (explained by ClearTax)",
  date: "Slabs checked 6 Jun 2026; rebate rule 24 Dec 2026",
  url: "https://cleartax.in/s/section-156-income-tax-act-2025",
};

export const GAIN_SHARE: SourceRow = {
  what: "Share of each equity sale that is taxable gain",
  value: pct(WITHDRAWAL_GAIN_FRACTION),
  source: `${OURS}. Assumes investments held for many years`,
  date: "In the planner on 24 Dec 2026",
};

export const CRASH: SourceRow = {
  what: "Bad-start test",
  value: `${pct(DECUMULATION_EARLY_SHOCK)} fall in year one, then no growth above inflation until year ${DECUMULATION_SHOCK_YEARS + 1}`,
  source: `${OURS}. A test, not a prediction`,
  date: "In the planner on 24 Dec 2026",
};
