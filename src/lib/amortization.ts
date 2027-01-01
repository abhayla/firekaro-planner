// Loan amortization helpers — derives end-year from outstanding balance + EMI + interest rate.

export function monthsRemaining(
  outstandingBalance: number,
  monthlyEMI: number,
  annualRatePercent: number,
): number {
  if (monthlyEMI <= 0 || outstandingBalance <= 0) return 0;
  const r = annualRatePercent / 12 / 100;
  if (r === 0) return Math.ceil(outstandingBalance / monthlyEMI);
  if (monthlyEMI <= outstandingBalance * r) return Infinity;
  // n = ln(EMI / (EMI - r*P)) / ln(1+r)
  const n = Math.log(monthlyEMI / (monthlyEMI - r * outstandingBalance)) / Math.log(1 + r);
  return Math.ceil(n);
}

/**
 * The end year of a loan whose balance is what is owed on `todayIso`. A balance typed today is
 * not April's: counting from April ended it up to a year early.
 */
export function endYearFromToday(
  outstandingBalance: number,
  monthlyEMI: number,
  annualRatePercent: number,
  todayIso: string,
): number | null {
  const [year, month] = todayIso.split("-").map(Number);
  return derivedEndYear(outstandingBalance, monthlyEMI, annualRatePercent, year!, month!);
}

export function derivedEndYear(
  outstandingBalance: number,
  monthlyEMI: number,
  annualRatePercent: number,
  // #176 (round 2 — BOTH now required, never a wall-clock default): the kernel pins
  // `lens.currentFY` and a caller that silently read `new Date()` would drift from it (a golden
  // master that shifts on 1 January, or even mid-FY as the MONTH ticks over, is not a golden
  // master — round 1 fixed startYear but left startMonth defaulting to the wall clock, which
  // alone moved a seed's endYear a year forward between two calls in the same FY). Every caller
  // passes both: the kernel's `financialYearStartYear(lens.currentFY)` + a FIXED month (seeds use
  // April, the FY start month, so a seed is deterministic for a given FY regardless of the day it
  // is loaded), or the store's `ui.currentFY`-derived year + the actual date for a live form.
  startYear: number,
  startMonth: number,
): number | null {
  const n = monthsRemaining(outstandingBalance, monthlyEMI, annualRatePercent);
  if (!Number.isFinite(n)) return null;
  const endMonth = startMonth + n;
  const endYear = startYear + Math.floor((endMonth - 1) / 12);
  return endYear;
}

export interface AmortStep {
  monthIndex: number;
  interest: number;
  principal: number;
  balance: number;
}

export function amortize(
  outstandingBalance: number,
  monthlyEMI: number,
  annualRatePercent: number,
  maxMonths = 600,
): AmortStep[] {
  const steps: AmortStep[] = [];
  const r = annualRatePercent / 12 / 100;
  let balance = outstandingBalance;
  for (let i = 1; i <= maxMonths && balance > 0; i++) {
    const interest = Math.max(0, balance * r);
    const principal = Math.max(0, monthlyEMI - interest);
    balance = Math.max(0, balance - principal);
    steps.push({ monthIndex: i, interest, principal, balance });
    if (monthlyEMI <= interest) break; // can never amortize
  }
  return steps;
}

/**
 * PV-annuity principal implied by an EMI, rate, and months remaining — the actual amount still
 * owed, not the undiscounted sum of future payments (which double-counts every rupee of interest
 * not yet due). Standard formula: P = EMI * (1 - (1+r)^-n) / r.
 */
export function outstandingPrincipalFromEMI(
  monthlyEMI: number,
  annualRatePercent: number,
  monthsRemaining: number,
): number {
  if (monthlyEMI <= 0 || monthsRemaining <= 0) return 0;
  const r = annualRatePercent / 12 / 100;
  if (r === 0) return Math.round(monthlyEMI * monthsRemaining);
  const pv = (monthlyEMI * (1 - Math.pow(1 + r, -monthsRemaining))) / r;
  return Math.round(pv);
}

/** Returns annual home-loan interest paid in this calendar year (used for Section 24 in tax math). */
export function annualInterestForYear(
  outstandingBalance: number,
  monthlyEMI: number,
  annualRatePercent: number,
  yearsFromNow = 0,
): number {
  const startMonth = yearsFromNow * 12;
  const endMonth = startMonth + 12;
  const steps = amortize(outstandingBalance, monthlyEMI, annualRatePercent, endMonth);
  return Math.round(
    steps.slice(startMonth, endMonth).reduce((sum, s) => sum + s.interest, 0),
  );
}
