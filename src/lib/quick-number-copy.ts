/**
 * T-378 (QN-1 + QN-4) — every word the `/quick` express path says, in ONE testable place.
 *
 * Design SSOT: `docs/design/2026-08-27-quick-number-gap-hero/option-c-merged.html` (copy is
 * transcribed from the mockup verbatim except where the product's real behaviour differs — the
 * spend card's EMI carve-out and the spouse-age assumption, both called out below).
 *
 * WHY A MODULE AND NOT TEMPLATE STRINGS: the 2026-08-27 lesson (COVERAGE-MATRIX A5/A13) is that a
 * "total" question written as a list reads as EXCLUSIVE — Abhay left his own stocks out of the
 * number. `quick-number-copy.spec.ts` asserts that every total question says ALL, names stocks, and
 * states the single exclusion. Copy that can regress silently is a correctness bug, not styling.
 *
 * The QN-4 explainer builders take LIVE `derive()` numbers as input and never re-compute anything
 * (contract section 5: numbers in the copy come from derive()/QN-2 outputs).
 */
import { formatINRCompact } from "@/lib/formatters";
import { PRESCRIPTION_GROWTH_CLAUSE } from "@/lib/required-contribution";

export type QuickCardKey =
  | "guess"
  | "you"
  | "spend"
  | "corpus"
  | "sip"
  | "spouse"
  | "kids"
  | "goals"
  | "house"
  | "loan";

export interface QuickCardCopy {
  key: QuickCardKey;
  question: string;
  hint: string;
}

/** The ten cards of Option C — same order, same copy. */
export const QUICK_CARDS: readonly QuickCardCopy[] = [
  {
    key: "guess",
    question: "Gut feel first: how much do you think you need to retire?",
    hint: "No maths yet — just your instinct. We'll compare it with the real number at the end.",
  },
  {
    key: "you",
    question: "How old are you, and when would you like to stop working?",
    hint: "We plan from today to age 90 — 40 years of spending, not 15. A guess is fine; you'll drag the age later.",
  },
  {
    key: "spend",
    question: "What does your household spend in a month?",
    hint:
      "Everything except your home-loan EMI — groceries, school fees, help, travel, fun, and a monthly share of " +
      "the lumpy ones people forget: insurance premiums, annual fees, festivals. " +
      "If you have a loan we add its EMI from the last card, so leaving it out here keeps it from being counted twice. " +
      "If your all-in spend (rent/EMI included) feels like ₹2.8 L a month and your EMI is ₹1 L, say 1.8 here.",
  },
  {
    key: "corpus",
    question: "Total of ALL your investments today?",
    hint:
      "Add everything up: mutual funds, stocks, ETFs, EPF, NPS, PPF, FDs, gold, bonds, crypto, " +
      "plots and any flat you don't live in. Leave out only the home you live in.",
  },
  {
    key: "sip",
    question: "How much of ALL your money goes into investments every month?",
    hint:
      "All of it: SIPs, stock and ETF buys, your PF plus employer PF, NPS, PPF, RDs — whatever you add every month. " +
      "This is the number we plan on, not the gap between your income and your spending.",
  },
  {
    key: "spouse",
    question: "Spouse's investments, if any?",
    hint:
      "ALL of theirs too — mutual funds, stocks, PF, NPS, gold, everything. Untick if not applicable. " +
      "We'll assume they're your age; change it in the full planner.",
  },
  {
    key: "kids",
    question: "Kids?",
    hint:
      "How many, and roughly how old? We date their education (at 18) and weddings (at 30) from this, and " +
      "count every goal in today's money.",
  },
  {
    key: "goals",
    question: "Their big costs, in today's money?",
    hint: "Undergrad for all kids (abroad? ₹75 L+ combined), post-grad if likely, and weddings.",
  },
  {
    key: "house",
    question: "Any big purchase coming — bigger home, car?",
    hint: "Net of what you'd sell. Most tools forget this; it moves your date.",
  },
  {
    key: "loan",
    question: "Home loan?",
    hint:
      "EMI, interest rate and years left. We add the EMI to your monthly spending. Today we keep it there " +
      "for the whole plan rather than dropping it the year the loan ends — deliberately cautious, so your " +
      "number can only be too big, never too small.",
  },
] as const;

/** The cards that ask for a TOTAL — the ones the ALL/stocks/one-exclusion copy rule governs. */
export const TOTAL_QUESTION_KEYS: readonly QuickCardKey[] = ["corpus", "sip", "spouse"];

/**
 * Card 3's live sanity line — the video's "Rs4.55 L of your Rs5 L, sound right?" moment (A15).
 *
 * The EMI is an ARGUMENT, not an afterthought: card 3 deliberately asks for spending WITHOUT the
 * home-loan EMI, so a check that adds only spend + investing is blind to a household's single
 * largest outflow and would happily bless Rs5.55 L of outgoings against a Rs5 L take-home.
 */
export function sanityLine(
  spendMonthly: number,
  sipMonthly: number,
  incomeMonthly: number,
  emiMonthly = 0,
  pfMonthly = 0,
  spendFixed = false,
  investsRest = false,
): string {
  if (!incomeMonthly || incomeMonthly <= 0) return "";
  // PF is cut before the take-home, so it is not counted against it.
  const outsidePf = Math.max(0, sipMonthly - pfMonthly);
  const out = spendMonthly + outsidePf + emiMonthly;
  const investing = investingWords(sipMonthly, outsidePf, pfMonthly);
  const share = Math.round((out / incomeMonthly) * 100);
  if (share > 105) {
    return `Spending${emiMonthly > 0 ? " plus the EMI" : ""} plus ${investing} = ${formatINRCompact(
      out,
    )} — more than your ${formatINRCompact(
      incomeMonthly,
    )} take-home. One of these is off; worth a check before moving on.`;
  }
  const leak = incomeMonthly - out;
  const leakNote =
    leak > 0
      ? investsRest
        ? ` The other ${formatINRCompact(leak)} is counted as invested, as you chose in the planner.`
        : spendFixed
        ? ` The other ${formatINRCompact(leak)} is not counted as spent or invested.`
        : ` The other ${formatINRCompact(
            leak,
          )} is going somewhere too — we count it as spending, so your number isn't flattered.`
      : "";
  return `Spending${emiMonthly > 0 ? " plus the EMI" : ""} plus ${investing} = ${formatINRCompact(
    out,
  )} of your ${formatINRCompact(incomeMonthly)} take-home (${share}%).${leakNote}`;
}

/**
 * T-378C finding F3 — `sanityLine()` only renders inside card 3, which comes BEFORE the SIP
 * (card 5) and the EMI (card 10) are known, so it can never actually catch the over-commitment it
 * exists to catch. By the LAST card (or the result screen) all three are known; this is the guard
 * that fires there. Distinct from `sanityLine()`'s always-on strip so the result screen doesn't
 * repeat the routine "X% of take-home" note — it only speaks up when the answers cannot all be true.
 */
export function overCommitmentWarning(
  spendMonthly: number,
  sipMonthly: number,
  incomeMonthly: number,
  emiMonthly: number,
  /** PF cut from pay: inside the investing figure, but never part of the take-home. */
  pfMonthly = 0,
): string {
  if (!incomeMonthly || incomeMonthly <= 0) return "";
  const outsidePf = Math.max(0, sipMonthly - pfMonthly);
  const unaccounted = incomeMonthly - spendMonthly - outsidePf - emiMonthly;
  if (unaccounted >= 0) return "";
  return (
    `Your spending (${formatINRCompact(spendMonthly)})${emiMonthly > 0 ? "," : " and"} ${
      pfMonthly > 0 ? investingWords(sipMonthly, outsidePf, pfMonthly) : `investing (${formatINRCompact(sipMonthly)})`
    }${emiMonthly > 0 ? ` and EMI (${formatINRCompact(emiMonthly)})` : ""} add up to ` +
    `${formatINRCompact(spendMonthly + outsidePf + emiMonthly)} — more than your ` +
    `${formatINRCompact(incomeMonthly)} take-home. These three answers can't all be true; worth a ` +
    `re-check before you trust the number below.`
  );
}

function investingWords(sipMonthly: number, outsidePf: number, pfMonthly: number): string {
  return pfMonthly > 0 && sipMonthly > 0
    ? `investing outside PF (about ${formatINRCompact(outsidePf)})`
    : "investing";
}

/** Said when the typed investing is less than the PF already cut from pay. */
export function pfAboveSipNote(sipMonthly: number, pfMonthly: number): string {
  if (!(sipMonthly > 0) || !(pfMonthly > sipMonthly)) return "";
  return (
    `The PF from your pay alone is about ${formatINRCompact(pfMonthly)} a month, more than the ` +
    `${formatINRCompact(sipMonthly)} you typed, so we count the PF as what you invest.`
  );
}

/** The "So far…" strip that appears once there is enough to say something honest. */
export const SO_FAR_PLACEHOLDER = "Answer a few more and your number appears here.";

/** Everything QN-4's explainers need. Every field is a LIVE derive()/solver output. */
export interface ExplainerInput {
  /** What is spent today, in all. Unset ⇒ only the figure at the stop age is known. */
  spendTodayAnnual?: number;
  /** Rent after upkeep and tax that pays spending once work stops. */
  rentAnnual?: number;
  /** True when that rent is at least the spending left from the stop age. */
  rentCoversSpending?: boolean;
  /** The part of `spendTodayAnnual` that is take-home the visitor did not account for. */
  unaccountedAnnual?: number;
  /** The yearly draw behind `baseCorpus`: spending after pension, plus `withdrawalTaxAnnual`. */
  annualExpensesToday: number;
  withdrawalTaxAnnual?: number;
  swrUsed: number;
  targetAge: number;
  planToAge: number;
  plannedGoalsLumpToday: number;
  /** What the goals layer actually ADDS to the number (goals + the extended-family contingency). */
  plannedGoalsCorpus: number;
  /**
   * The base corpus, taken from the kernel rather than re-divided here. `annualExpensesToday /
   * swrUsed` looked equivalent but is not: the kernel capitalises expenses NET of post-tax NPS
   * annuity income, so re-dividing over-sums the steps for anyone holding NPS.
   */
  baseCorpus: number;
  /** The medical money the kernel adds: the 20% shock reservation plus `healthPremium`. */
  healthcareReservation: number;
  /** The part of it that pays health insurance after the job; absent or 0 when not counted. */
  healthPremium?: number;
  currentCorpus: number;
  monthlyContributionReal: number;
  expectedReturn: number;
  /** General CPI — the DISPLAY deflator only (ADR-0006). Never the rate the target grows at. */
  inflation: number;
  /**
   * ADR-0006 — the household spending BASKET (`derive().householdInflation`, ~6.2% on defaults):
   * the rate the FIRE target itself grows at. It is a different number from `inflation` and the
   * copy must never conflate them, which is exactly what the pre-ADR-0006 wording did.
   */
  householdInflation: number;
  yearsToTarget: number;
  haveAtTargetReal: number;
  needReal: number;
  needNominal: number;
  targetYear: number;
  guess?: number;
  /** Goals due before the stop, today's rupees: paid from savings on the way, not in the number. */
  goalsPaidBeforeReal?: number;
  /** The first goal savings cannot fully pay when it falls due: never say they pay it. */
  unpaidGoal?: { label: string; shortToday: number };
}

const pct = (v: number, dp = 1) => `${(v * 100).toFixed(dp)}%`;

/** B5 + A17 — the five "why is the number so big?" bullets, from Option C. */
export function whySoBigBullets(input: ExplainerInput): string[] {
  const drawdown = Math.max(0, Math.round(input.planToAge - input.targetAge));
  const guessEcho =
    input.guess && Number.isFinite(input.guess) && input.guess > 0
      ? ` Your gut said ${formatINRCompact(input.guess)}.`
      : "";
  return [
    `You'll live off it for about ${drawdown} years, not 15. Retire at ${input.targetAge}, plan to ${input.planToAge}.${guessEcho}`,
    "Lifestyle creep. You came to the city by train; you won't go back by train. The Seltos doesn't become an Alto at 50.",
    "Healthcare and help cost more with age — and rise faster than everything else. We inflate the " +
      "medical slice of your spending at 9% a year (CPI-Health plus a private-tariff margin), and on " +
      "top of that set aside an extra 20% of the corpus purely for medical shocks no premium pays.",
    "Taxes don't retire. Withdrawals get taxed, so your number is big enough to pay that tax as well as " +
      "your spending.",
    "Every withdrawal restarts the clock. Pulling money out for a wedding or a house every few years quietly kills the compounding you were counting on.",
  ];
}

/** What is spent today, and the different figure the plan carries at the stop age. */
function spendingSentence(input: ExplainerInput, tax: number): string {
  const atStop = input.annualExpensesToday - tax;
  const today = input.spendTodayAnnual ?? atStop;
  const unaccounted = input.unaccountedAnnual ?? 0;
  const parts =
    unaccounted >= 1000
      ? ` That is ${formatINRCompact(today - unaccounted)} you typed and ${formatINRCompact(
          unaccounted,
        )} of take-home you did not account for, which we count as spending.`
      : "";
  const later =
    Math.abs(atStop - today) >= 1000
      ? ` At age ${input.targetAge} we count ${formatINRCompact(
          atStop,
        )} a year in today's money, after leaving out any pension${(input.rentAnnual ?? 0) > 0 ? `, ${formatINRCompact(input.rentAnnual!)} a year of rent that goes on,` : ""} and any loans or bills that end before then, and allowing for costs that rise faster than prices.`
      : "";
  return `You spend ${formatINRCompact(today)} a year today.${parts}${later}`;
}

/**
 * B1–B3 — "how we got this", carrying the live numbers.
 *
 * The steps MUST add up to the headline. An earlier draft showed only base + goals and left the
 * medical reservation and the extended-family contingency out — 17% of the number unexplained,
 * which is worse than not explaining at all: a user who adds up the steps gets a different figure
 * from the hero sitting beside them.
 */
export function howWeGotThis(input: ExplainerInput): string[] {
  const drawdown = Math.max(0, Math.round(input.planToAge - input.targetAge));
  // The corpus covers the spending AND the tax on drawing it (ADR-0009).
  const tax = input.withdrawalTaxAnnual ?? 0;
  const taxClause = tax >= 1000 ? `, plus about ${formatINRCompact(tax)} a year of tax on those withdrawals` : "";
  const onTheWay = input.goalsPaidBeforeReal ?? 0;
  const paidClause =
    onTheWay >= 1000
      ? ` About ${formatINRCompact(onTheWay)} of them fall due before age ${input.targetAge}, so they are not in this layer. ${
          input.unpaidGoal
            ? `Your savings do not fully cover ${input.unpaidGoal.label} (short by about ${formatINRCompact(input.unpaidGoal.shortToday)} in today's rupees): the date assumes you borrow that and repay it.`
            : "Your savings pay them on the way, and the date allows for them."
        }`
      : "";
  const spendingStep = input.rentCoversSpending
    ? `You spend ${formatINRCompact(input.spendTodayAnnual ?? input.annualExpensesToday)} a year today. From age ${
        input.targetAge
      }, rent that goes on, about ${formatINRCompact(input.rentAnnual ?? 0)} a year, covers what you would still spend, together with any pension. We still hold ${formatINRCompact(
        input.baseCorpus,
      )} for it, about six months' spending, in case a tenant leaves.`
    : `${spendingSentence(input, tax)} To draw that safely for ${drawdown} years — age ${input.targetAge} to ${input.planToAge} — we keep withdrawals at ${pct(
      input.swrUsed,
      2,
    )} of the corpus${taxClause}, which needs ${formatINRCompact(input.baseCorpus)}.`;
  return [
    spendingStep,
    `Plus your one-off goals in today's money — education, post-grad, weddings, any big purchase — ${formatINRCompact(
      input.plannedGoalsLumpToday,
    )}. With the buffer we keep for extended family, that layer adds ${formatINRCompact(
      input.plannedGoalsCorpus,
    )}. Every planned purchase counts, not just the ones we label.${paidClause}`,
    `Plus ${formatINRCompact(
      input.healthcareReservation - (input.healthPremium ?? 0),
    )} reserved purely for medical shocks — 20% of ${(input.rentAnnual ?? 0) > 0 ? "what your spending would need without the rent" : "today's living part"}, grown at medical prices to age ${input.targetAge}, because health is the one cost that reliably outruns everything else.` +
      ((input.healthPremium ?? 0) > 0
        ? ` And about ${formatINRCompact(input.healthPremium!)} for your family's health insurance from age ${input.targetAge}, when you stop, once no employer pays it (an estimate, unless you typed a premium or already pay more).`
        : ""),
    // #207: the monthly figure is a STARTING amount that rises with income, not a flat one held
    // for `yearsToTarget` years. "X a month ... for 17 years" read as flat; the one exported clause
    // (`PRESCRIPTION_GROWTH_CLAUSE`) fixes that, drift-locked in `lens-coverage-invariant.spec.ts`.
    `Your ${formatINRCompact(input.currentCorpus)} plus ${formatINRCompact(
      input.monthlyContributionReal,
    )} a month to start — ${PRESCRIPTION_GROWTH_CLAUSE} — grow at ${pct(input.expectedReturn)} for ${input.yearsToTarget} years, while the ` +
      `number you're chasing keeps rising at ${pct(
        input.householdInflation,
        1,
      )} a year, your own spending basket. We then show everything in today's rupees (deflated at ` +
      `${pct(input.inflation, 0)} general inflation) — ${formatINRCompact(input.haveAtTargetReal)}` +
      `${onTheWay >= 1000 ? " left after paying the goals due on the way" : ""}.`,
    `The scary number others quote (${formatINRCompact(
      input.needNominal,
    )}) is that same target grown at your basket into ${input.targetYear} rupees. We show both; ` +
      "the today's-rupee figures are the identical plan, just deflated at general inflation.",
  ];
}

/**
 * #223 — a one-line honesty note for the result screen, shown ONLY when the user said their
 * salary has EPF. It exists so the plan is transparent about WHY the monthly contribution figure
 * includes PF, without touching `howWeGotThis()`'s locked 5-bullet shape (`quick-number-copy.spec.ts`).
 * When `hasEpf` is false there is nothing to caveat — the module invents no PF for that case.
 */
export function epfNote(hasEpf: boolean): string {
  if (!hasEpf) return "";
  return (
    "Your monthly investing figure includes the EPF your employer deducts and matches — real, " +
    "mandatory saving, not something we added on top."
  );
}

/** The assumptions strip — names the horizon the SWR was chosen for (B2). */
export function assumptionsLine(input: ExplainerInput): string {
  const drawdown = Math.max(0, Math.round(input.planToAge - input.targetAge));
  return `${pct(input.inflation)} general inflation (your spending basket ${pct(
    input.householdInflation,
    1,
  )}) · ${pct(input.expectedReturn)} return · ${pct(
    input.swrUsed,
    2,
  )} safe withdrawal (for a ${drawdown}-yr drawdown) · money lasts to age ${input.planToAge}. Honest defaults, not sales defaults — every one is editable in the full planner.`;
}

/** C7 — the honesty framing under the plan summary. */
export const PLAN_HONESTY_LINE =
  "This part is arithmetic — it can't go wrong. What can go wrong is whether the monthly amount actually happens. " +
  "Returns may be 10% one decade and 14% the next; the moves you pick are what you control.";

/**
 * gh #169 — the caveat now reflects what card 4 ACTUALLY booked: the equity share you typed as
 * equity, and the PF/PPF/NPS/FD share you told us about as a locked, debt-return holding. When the
 * debt share is 0% (unanswered, or genuinely none) the wording still needs to be honest about that
 * — the corpus really is one equity line then, not a hidden simplification.
 */
export function quickPortfolioCaveat(debtSharePercentValue: number, depositSharePercentValue = 0): string {
  const deposits = Math.min(100, depositSharePercentValue);
  const debt = Math.min(debtSharePercentValue, 100 - deposits);
  const parts = [
    debt > 0 ? `${debt}% in EPF, PPF or NPS (locked, ~7%)` : "",
    deposits > 0 ? `${deposits}% in bank FDs or RDs (~7%, taxed as income)` : "",
  ].filter(Boolean);
  if (parts.length > 0) {
    return (
      `You told us your corpus holds ${parts.join(" and ")}, so we booked that separately and the ` +
      "rest as equity at 12%. The full planner lets you split it holding-by-holding for an exact blend."
    );
  }
  return (
    "One simplification you should know about: we booked your whole corpus as one equity holding at " +
    "12% because you told us none of it sits in EPF, PPF, NPS or FDs. If that's not quite right, " +
    "the full planner lets you split it holding-by-holding for an exact blend."
  );
}

/** D1/D3–D6 — what the express path deliberately leaves to the full planner. */
export const FULL_PLANNER_ADDS: readonly string[] = [
  "Your actual funds: how many you hold (20 funds is close to owning the whole index; 5–10 is enough) and direct vs regular per fund",
  "Large / mid / small / gold mix against a target like 60/15/10/5, and a nudge when any slice drifts 5 points",
  "Your return vs the index — are you actually getting the 12% we assumed?",
  "Insurance gaps, tax regime, EPF and NPS rules, and the locked-vs-liquid check for retiring early",
];
