// The Verma Family (every name and figure here is invented) — single-income mid-40s accumulator with a homemaker spouse.
// An invented household for the sample switcher: one
// salaried earner (~₹36L CTC) + a spouse who is not in paid work now
// (her earlier EPF + investments live on), one school-age child, a full-spread
// portfolio that exercises ALL 12 investment types, a side Pvt-Ltd entity, two
// loans, and the family-layer education/marriage goals. Owns its primary home in
// Pune + a second let-out flat. Target retire age 50 is an ASPIRATION — the honest
// derived FIRE age lands in the mid-60s (~23 yrs out): one ₹36L income supporting a
// homemaker spouse + child + parents, carrying ₹1.3Cr of education/wedding goals on
// top of the retirement corpus, genuinely can't FIRE at 50 — and the planner says so
// (objective 1: tell the truth, not a flattering number).
import type { useHouseholdStore } from "@/stores/household";
import type { useAssumptionsStore } from "@/stores/assumptions";
import { derivedEndYear } from "@/lib/amortization";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { financialYearStartYear } from "@/lib/derive-overrides";

type HStore = ReturnType<typeof useHouseholdStore>;
type AStore = ReturnType<typeof useAssumptionsStore>;

/** #176 round 2 — see `loadSeedPersona`'s doc comment for why `currentFY` exists and defaults. */
export function loadVermasSeed(
  household: HStore,
  assumptions: AStore,
  currentFY: string = getCurrentFinancialYear(),
) {
  household.resetAll();
  assumptions.reset();

  household.setHouseholdName("The Verma Family");
  household.setSetupMode("Couple+Children");

  // ----- Members (explicit DOBs — an invented persona, not age-derived) -----
  const arjun = household.addMember({
    id: "arjun",
    name: "Arjun Verma",
    dateOfBirth: "1981-11-19",
    role: "ADULT",
    targetRetirementAge: 50, // aspiration — the headline FIRE age is derived, not this (see derive.ts)
    planToAge: 90,
    // Hike is a blended long-run average (good-year-8 / lean-year-5 / no-hike-0
    // years average out) — the model carries one forward rate, not a per-year sequence.
    salary: {
      annualCTC: 3600000,
      hikePercent: 5,
      employerNpsAnnual: 100000, // corporate-NPS 80CCD(2) line (deductible in both regimes)
      basicAnnual: 1440000, // 40% of CTC — caps the 80CCD(2) deduction
      employerSector: "private",
      epsMembership: "before2026",
    },
    city: "Metro", // Pune
    health: "Healthy",
    riskAppetite: "Moderate",
    marital: "Married",
    employmentStatus: "Employed",
  });
  const meera = household.addMember({
    id: "meera",
    name: "Meera Verma",
    dateOfBirth: "1981-04-15",
    // gh #34/#67: a homemaker / non-earning spouse is a first-class ADULT (no salary, no active
    // business → derived isEarning = false) whose longevity (planToAge 92) MUST extend the household
    // plan horizon, not a child DEPENDENT.
    role: "ADULT",
    relation: "Spouse",
    planToAge: 92,
    city: "Metro",
    health: "Healthy",
    riskAppetite: "Moderate",
    marital: "Married",
  });
  household.addMember({
    id: "tara",
    name: "Tara Verma",
    dateOfBirth: "2014-07-15",
    role: "DEPENDENT",
    relation: "Child",
    city: "Metro",
    health: "Healthy",
    educationStage: "Secondary", // 7th standard
    riskAppetite: "Conservative",
    marital: "Single",
  });

  // ----- EPF/VPF (type 1 of 12) -----
  // Auto-flow creates Arjun's EPF line (12%+12% of basic); then set the accrued balance.
  household.autoFlowSalaryToEPF();
  const arjunEPF = household.data.investments.find(
    (i) => i.type === "EPF_VPF" && i.ownerId === "arjun",
  );
  if (arjunEPF) arjunEPF.value = 3000000; // accrued balance
  // Meera's EPF is frozen from earlier employment,
  // no ongoing contribution. Added manually (no salary ⇒ auto-flow skips her).
  household.addInvestment({
    type: "EPF_VPF",
    label: "EPF (frozen — earlier years)",
    value: 2000000,
    monthlyContribution: 0,
    ownerId: "meera",
  });

  // ----- The other 11 investment types -----
  // SIP amounts sized so total household contributions (incl. the ₹28.8k EPF
  // auto-flow) stay within the single-income surplus — the #12 invariant: a
  // household cannot invest more than it saves.
  household.addInvestment({
    type: "Stocks",
    label: "Direct equity portfolio",
    value: 2000000,
    monthlyContribution: 15000,
    ownerId: "arjun",
    holdingsCount: 25,
  });
  household.addInvestment({
    type: "MutualFunds",
    label: "Mutual fund SIPs (multi-cap)",
    value: 4000000,
    monthlyContribution: 20000,
    ownerId: "arjun",
  });
  household.addInvestment({
    type: "MutualFunds",
    label: "Meera's mutual funds (earlier years)",
    value: 2500000,
    monthlyContribution: 0,
    ownerId: "meera",
  });
  household.addInvestment({
    type: "PPF",
    label: "PPF account",
    value: 2000000,
    monthlyContribution: 10000,
    ownerId: "arjun",
  });
  household.addInvestment({
    type: "PPF",
    label: "PPF account",
    value: 1500000,
    monthlyContribution: 10000,
    ownerId: "meera",
  });
  household.addInvestment({
    type: "NPS",
    label: "NPS Tier-I",
    value: 1000000,
    monthlyContribution: 8000,
    ownerId: "arjun",
    npsTier: "I",
  });
  household.addInvestment({
    type: "RealEstate",
    label: "3BHK Pune",
    value: 10000000,
    ownerId: "Joint",
    realEstateRole: "PrimaryResidence",
    city: "Metro",
  });
  household.addInvestment({
    type: "RealEstate",
    label: "2BHK (let out)",
    value: 4000000,
    whenYouStop: "Sell",
    ownerId: "Joint",
    realEstateRole: "Investment",
    city: "Metro",
  });
  household.addInvestment({
    type: "Gold",
    label: "Family gold + SGB",
    value: 1200000,
    ownerId: "Joint",
    subtype: "Physical",
  });
  household.addInvestment({
    type: "FD",
    label: "Emergency fund FD",
    value: 800000,
    ownerId: "Joint",
  });
  household.addInvestment({
    type: "Crypto",
    label: "Crypto (BTC/ETH)",
    value: 150000,
    ownerId: "arjun",
    coin: "BTC/ETH",
  });
  household.addInvestment({
    type: "ESOP",
    label: "Employer RSUs",
    value: Math.round((1500000 * 60) / 100), // 60% vested of ₹15L
    ownerId: "arjun",
    totalGrantValue: 1500000,
    vestedPercent: 60,
    grantorCountry: "US",
  });
  household.addInvestment({
    type: "International",
    label: "US index FoF (LRS)",
    value: 600000,
    ownerId: "arjun",
    internationalRoute: "FoF",
  });
  household.addInvestment({
    type: "REIT",
    label: "Listed REIT",
    value: 200000,
    ownerId: "arjun",
  });

  // ----- Side entity + other income -----
  const sideCo = household.addBusiness({
    name: "Side Ventures Pvt Ltd",
    legalKind: "PvtLtd",
    annualProfit: 400000,
    frequency: "A",
    sharePercent: 100,
    ownerId: "arjun",
    isOperated: true,
  });
  household.addOtherIncome({
    type: "Rental",
    source: "Direct",
    label: "Let-out flat rental",
    amount: 15000,
    frequency: "M",
    ownerId: "Joint",
    isTaxExempt: false,
  });
  household.addOtherIncome({
    type: "Dividend",
    source: sideCo.id,
    sourceEntityId: sideCo.id,
    label: "Side Ventures Pvt Ltd dividend",
    amount: 40000,
    frequency: "A",
    ownerId: "arjun",
    isTaxExempt: false, // Pvt Ltd dividend taxed at slab post-DDT abolition
  });
  household.addOtherIncome({
    type: "Interest",
    source: "Direct",
    label: "Savings + FD interest",
    amount: 30000,
    frequency: "A",
    ownerId: "Joint",
    isTaxExempt: false,
  });

  // ----- Expenses (avg discretionary EXCLUDES rent/EMI/insurance/SIPs) -----
  household.setAvgMonthly(70000);
  household.addRecurring({
    label: "Society maintenance",
    amount: 5000,
    frequency: "M",
    source: "manual",
  });
  household.addRecurring({
    label: "Property tax",
    amount: 20000,
    frequency: "A",
    source: "manual",
  });
  // Sandwich-gen parents support → healthcare inflation bucket (grows at the 14% medical rate).
  household.addRecurring({
    label: "Parents support (Arjun's parents)",
    amount: 20000,
    frequency: "M",
    source: "manual",
    kind: "parents",
    inflationBucket: "healthcare",
  });
  household.addRecurring({
    label: "Tara's school fees",
    amount: 12000,
    frequency: "M",
    source: "manual",
    inflationBucket: "education",
  });

  // ----- Family-layer goals -----
  household.addPlannedFuture({
    label: "Tara's higher education",
    todayAmount: 10000000,
    targetYear: 2032, // Tara ~18
    isMultiYear: true,
    durationYears: 4,
    kind: "education",
    inflationBucket: "education",
  });
  household.addPlannedFuture({
    label: "Tara's wedding",
    todayAmount: 3000000,
    targetYear: 2040,
    isMultiYear: false,
    kind: "marriage",
  });
  household.addPlannedFuture({
    label: "Car replacement",
    todayAmount: 1200000,
    targetYear: 2029,
    isMultiYear: false,
  });
  household.addPlannedFuture({
    label: "Foreign vacation",
    todayAmount: 300000,
    targetYear: 2027,
    isMultiYear: false,
  });

  // ----- Liabilities -----
  // #176 round 2: BOTH startYear and startMonth pinned — startMonth to April (the FY's own start
  // month), never `new Date()` — so this seed's endYears are deterministic for a given FY.
  const loanStartYear = financialYearStartYear(currentFY) ?? new Date().getFullYear();
  const loanStartMonth = 4;
  const homeBalance = 2500000;
  const homeEMI = 38000;
  const homeRate = 8.5;
  household.addLiability({
    name: "SBI Home Loan",
    type: "HomeLoan",
    outstandingBalance: homeBalance,
    monthlyEMI: homeEMI,
    interestRate: homeRate,
    ownerId: "arjun",
    isSharedWithSpouse: true,
    derivedEndYear:
      derivedEndYear(homeBalance, homeEMI, homeRate, loanStartYear, loanStartMonth) ?? undefined,
  });
  const carBalance = 500000;
  const carEMI = 15000;
  const carRate = 9.5;
  household.addLiability({
    name: "Car Loan",
    type: "CarLoan",
    outstandingBalance: carBalance,
    monthlyEMI: carEMI,
    interestRate: carRate,
    ownerId: "arjun",
    isSharedWithSpouse: false,
    derivedEndYear:
      derivedEndYear(carBalance, carEMI, carRate, loanStartYear, loanStartMonth) ?? undefined,
  });

  // ----- Insurance -----
  household.addInsurance({
    type: "Health",
    provider: "Family floater",
    sumAssured: 1200000,
    annualPremium: 25000,
    insuredPersonId: "arjun",
  });
  household.addInsurance({
    type: "Life",
    provider: "HDFC Click2Protect (term)",
    sumAssured: 25000000,
    annualPremium: 20000,
    insuredPersonId: "arjun",
  });
  // Token term on the homemaker spouse — intentionally trips the "cover for a
  // non-earner is uncommon" adequacy advisory (a live demo of that chip).
  household.addInsurance({
    type: "Life",
    provider: "LIC term",
    sumAssured: 4000000,
    annualPremium: 6000,
    insuredPersonId: "meera",
  });
  household.addInsurance({
    type: "Vehicle",
    provider: "HDFC Ergo Comprehensive",
    sumAssured: 600000,
    annualPremium: 15000,
    insuredPersonId: "arjun",
  });

  household.markProfileComplete();
  household.markWizardComplete();

  void arjun;
  void meera;
}
