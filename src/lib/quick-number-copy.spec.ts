import { describe, it, expect } from "vitest";
import {
  QUICK_CARDS,
  TOTAL_QUESTION_KEYS,
  whySoBigBullets,
  howWeGotThis,
  assumptionsLine,
  FULL_PLANNER_ADDS,
  PLAN_HONESTY_LINE,
  quickPortfolioCaveat,
  sanityLine,
  overCommitmentWarning,
  epfNote,
  pfAboveSipNote,
  type ExplainerInput,
} from "./quick-number-copy";
import { formatINRCompact } from "@/lib/formatters";

// The fixture is INTERNALLY CONSISTENT on purpose: base + goals layer + reservation == needReal,
// and base == annualExpensesToday / swrUsed. An earlier fixture was off by 19% and the reconcile
// test still passed, because that test compared a sum to itself (blind verification finding 1).
const BASE_CORPUS = 5_83_78_378; // 21.6 L / 3.7%
const GOALS_CORPUS = 3_78_00_000;
const HEALTHCARE = 1_16_00_000;

const explainer: ExplainerInput = {
  annualExpensesToday: 21_60_000,
  swrUsed: 0.037,
  targetAge: 50,
  planToAge: 90,
  plannedGoalsLumpToday: 3_25_00_000,
  plannedGoalsCorpus: GOALS_CORPUS,
  healthcareReservation: HEALTHCARE,
  baseCorpus: BASE_CORPUS,
  currentCorpus: 1_50_00_000,
  monthlyContributionReal: 1_75_000,
  expectedReturn: 0.12,
  inflation: 0.06,
  householdInflation: 0.0624,
  yearsToTarget: 12,
  haveAtTargetReal: 6_10_00_000,
  needReal: BASE_CORPUS + GOALS_CORPUS + HEALTHCARE,
  needNominal: 18_29_00_000,
  targetYear: 2038,
  guess: 10_00_00_000,
};

describe("quick-number copy — the ten cards", () => {
  it("has exactly the ten Option-C cards in order", () => {
    expect(QUICK_CARDS).toHaveLength(10);
    expect(QUICK_CARDS.map((c) => c.key)).toEqual([
      "guess",
      "you",
      "spend",
      "corpus",
      "sip",
      "spouse",
      "kids",
      "goals",
      "house",
      "loan",
    ]);
  });

  it("every card carries a question and a hint", () => {
    for (const c of QUICK_CARDS) {
      expect(c.question.length, c.key).toBeGreaterThan(3);
      expect(c.hint.length, c.key).toBeGreaterThan(10);
    }
  });

  // The 2026-08-27 lesson: Abhay left his stocks out because the copy read as an exclusive list.
  // Every "total" question must say ALL first, name stocks, and state the ONE exclusion.
  it("every total question says ALL, names stocks and states the single exclusion", () => {
    for (const key of TOTAL_QUESTION_KEYS) {
      const card = QUICK_CARDS.find((c) => c.key === key);
      expect(card, key).toBeTruthy();
      const text = `${card!.question} ${card!.hint}`;
      expect(text, `${key}: must say ALL`).toMatch(/\bALL\b/);
      expect(text.toLowerCase(), `${key}: must name stocks`).toContain("stock");
    }
    const corpus = QUICK_CARDS.find((c) => c.key === "corpus")!;
    expect(`${corpus.question} ${corpus.hint}`.toLowerCase()).toContain(
      "leave out only the home you live in",
    );
  });

  it("the spend card states the EMI carve-out so the EMI is never double-counted", () => {
    const spend = QUICK_CARDS.find((c) => c.key === "spend")!;
    expect(`${spend.question} ${spend.hint}`.toLowerCase()).toContain("emi");
  });

  // T-378C finding F1: the worked example used to say "Say 2.8" for an all-in figure that already
  // includes the EMI — directly contradicting the EMI-exclusion clause one sentence earlier and
  // inflating a real user's number by the EMI's SWR-multiplied share (~₹3.69 Cr for a ₹1L EMI).
  // The example MUST quote the EMI-EXCLUDED figure, never the all-in one, as its "say N" answer.
  it("the spend card's worked example names the EMI-excluded figure, not the all-in one", () => {
    const spend = QUICK_CARDS.find((c) => c.key === "spend")!;
    const hint = spend.hint;
    const sayMatch = hint.match(/say ([\d.]+)/i);
    expect(sayMatch, "hint must contain a worked 'say N' example").toBeTruthy();
    const said = Number(sayMatch![1]);
    const allInMatch = hint.match(/₹([\d.]+)\s*L a month/i);
    expect(allInMatch, "hint must name the all-in figure it is excluding the EMI from").toBeTruthy();
    const allIn = Number(allInMatch![1]);
    const emiMatch = hint.match(/EMI is ₹([\d.]+)\s*L/i);
    expect(emiMatch, "hint must name the EMI it is excluding").toBeTruthy();
    const emi = Number(emiMatch![1]);
    // The "say" figure must equal all-in minus EMI, never the all-in figure itself.
    expect(said).toBeCloseTo(allIn - emi, 5);
    expect(said).not.toBeCloseTo(allIn, 5);
  });
});

describe("quick-number copy — QN-4 explainers", () => {
  it("why-so-big has five bullets incl. broken compounding, and no unsourced survey claim", () => {
    const bullets = whySoBigBullets(explainer);
    expect(bullets).toHaveLength(5);
    const all = bullets.join(" ").toLowerCase();
    expect(all).toContain("40 years");
    expect(all).toContain("lifestyle");
    expect(all).toContain("healthcare");
    expect(all).toContain("tax");
    expect(all).toContain("restarts the clock");
    expect(all).not.toContain("4–6×");
  });

  it("the healthcare bullet names the RATE it actually uses, not a vibe (ADR-0006)", () => {
    const bullet = whySoBigBullets(explainer)[2];
    expect(bullet, "the medical slice inflates at 9%, the re-grounded bucket rate").toContain("9%");
    expect(bullet, "the 20% shock reserve is a separate, disjoint thing").toContain("20%");
    // The 13-14% figure is an insurer claims-cost trend, not a price index — it must not be quoted
    // here as the rate we inflate spending at (FinTech HIGH-3).
    expect(bullet).not.toMatch(/1[34]%/);
  });

  it("echoes the user's own guess in the first bullet when one was given", () => {
    expect(whySoBigBullets(explainer)[0]).toContain("₹10.00 Cr");
    // No guess → no fabricated echo (rule 31: never invent the user's answer).
    const noGuess = whySoBigBullets({ ...explainer, guess: undefined })[0];
    expect(noGuess).not.toContain("Your gut said");
  });

  it("how-we-got-this is five steps carrying the LIVE derive() numbers", () => {
    const steps = howWeGotThis(explainer);
    expect(steps).toHaveLength(5);
    // Step 1: annual spend, the horizon SWR and the resulting base corpus.
    expect(steps[0]).toContain("₹21.60 L");
    expect(steps[0]).toContain("3.70%");
    expect(steps[0]).toContain("40 years");
    // Step 2: the planned-goals lump (T-376: every planned goal counts) AND what it adds.
    expect(steps[1]).toContain("₹3.25 Cr");
    expect(steps[1]).toContain("₹3.78 Cr");
    // Step 3: the medical reservation — without it the steps do not add up to the headline.
    expect(steps[2]).toContain("₹1.16 Cr");
    // With health cover counted (F10) the medical sentence names both parts, which still add up.
    const covered = howWeGotThis({ ...explainer, healthPremium: 36_00_000 })[2];
    expect(covered).toContain("₹80.00 L reserved purely for medical shocks");
    expect(covered).toContain("₹36.00 L for your family's health insurance");
    // Step 4: corpus + monthly, the growth rate, AND — ADR-0006 — the fact that the target
    // itself keeps rising at the household BASKET while figures are shown deflated at general CPI.
    // The old wording ("we remove 6% inflation so you compare like with like") described a target
    // that stood still, which is precisely the model gh #167 removed.
    expect(steps[3]).toContain("12.0%");
    expect(steps[3], "must name the basket the target grows at").toContain("6.2%");
    expect(steps[3], "must name the general-CPI deflator separately").toContain("6% general inflation");
    expect(steps[3]).toContain("₹6.10 Cr");
    // The two rates must be distinguishable in the sentence — conflating them is the bug.
    expect(steps[3]).toMatch(/spending basket/);
    // Step 5: the same number in future rupees, shown once, grown at the basket (not at CPI).
    expect(steps[4]).toContain("₹18.29 Cr");
    expect(steps[4]).toContain("2038");
    expect(steps[4]).toMatch(/grown at your basket/);
    expect(steps[4], "the retired 'plan in today's' claim must be gone").not.toMatch(
      /plan in today's/,
    );
  });

  it("the assumptions line names the horizon the SWR was chosen for", () => {
    const line = assumptionsLine(explainer);
    // ADR-0006: the strip must show BOTH rates and label which is which — a bare "6.0% inflation"
    // reads as the one rate that drives everything, which stopped being true.
    expect(line).toContain("6.0% general inflation");
    expect(line).toContain("your spending basket 6.2%");
    expect(line).toContain("12.0% return");
    expect(line).toContain("3.70% safe withdrawal");
    expect(line).toContain("40-yr drawdown");
    expect(line).toContain("money lasts to age 90");
  });

  it("the five steps reconcile to the headline they explain", () => {
    // The real assertion: the three components the steps name must ADD UP to `needReal` — the very
    // figure the hero prints beside them. Anything else is shape, not substance.
    const sum =
      explainer.baseCorpus + explainer.plannedGoalsCorpus + explainer.healthcareReservation;
    expect(sum).toBeCloseTo(explainer.needReal, 0);

    // And the rendered strings must quote those same components, not re-derive them.
    const steps = howWeGotThis(explainer);
    expect(steps[0]).toContain(formatINRCompact(explainer.baseCorpus));
    expect(steps[1]).toContain(formatINRCompact(explainer.plannedGoalsCorpus));
    expect(steps[2]).toContain(formatINRCompact(explainer.healthcareReservation));
  });

  it("quotes the kernel's base corpus rather than re-dividing the expenses", () => {
    // An NPS-holding household capitalises expenses NET of the annuity income, so the base is
    // SMALLER than annualExpenses / SWR. Re-deriving it here would over-sum the steps.
    const withNps: ExplainerInput = { ...explainer, baseCorpus: BASE_CORPUS - 50_00_000 };
    expect(howWeGotThis(withNps)[0]).toContain(formatINRCompact(BASE_CORPUS - 50_00_000));
    expect(howWeGotThis(withNps)[0]).not.toContain(formatINRCompact(BASE_CORPUS));
  });

  it("at 0% debt share, names the single-equity-line simplification rather than hiding it", () => {
    const caveat = quickPortfolioCaveat(0);
    expect(caveat).toContain("EPF");
    expect(caveat).toContain("whole corpus as one equity");
  });

  it("gh #169 — at a stated debt share, states what was actually booked, not the old blanket claim", () => {
    const caveat = quickPortfolioCaveat(30);
    expect(caveat).toContain("30%");
    expect(caveat).toContain("EPF");
    expect(caveat).not.toContain("whole corpus as one equity");
  });

  it("the sanity line counts the EMI and names the unaccounted rupee", () => {
    const impossible = sanityLine(2_80_000, 1_75_000, 5_00_000, 1_00_000);
    expect(impossible).toContain("more than your");
    const ok = sanityLine(1_80_000, 1_75_000, 5_00_000, 1_00_000);
    expect(ok).toContain("₹45.0K");
    expect(ok).toContain("count it as spending");
    expect(sanityLine(1_80_000, 1_75_000, 0, 1_00_000)).toBe("");
  });

  // T-378C finding F3: the over-commitment guard was architecturally dead — it only rendered on
  // card 3, before the SIP (card 5) and EMI (card 10) were known. This is the guard that fires
  // once all three are known (last card / result screen).
  it("overCommitmentWarning fires only when spend+sip+emi exceeds take-home", () => {
    // AMIT-shaped answers: 1.8L spend + 1.75L sip + 1L emi = 4.55L against 5L take-home — fine.
    expect(overCommitmentWarning(1_80_000, 1_75_000, 5_00_000, 1_00_000)).toBe("");
    // Bump spend past the take-home: 2.8L spend + 1.75L sip + 1L emi = 5.55L against 5L — impossible.
    const warning = overCommitmentWarning(2_80_000, 1_75_000, 5_00_000, 1_00_000);
    expect(warning).not.toBe("");
    expect(warning).toContain("can't all be true");
    expect(warning).toContain(formatINRCompact(5_55_000));
  });

  it("overCommitmentWarning is silent with no income given (nothing to check against)", () => {
    expect(overCommitmentWarning(2_80_000, 1_75_000, 0, 1_00_000)).toBe("");
  });

  it("keeps the honesty framing and the full-planner list", () => {
    expect(PLAN_HONESTY_LINE.toLowerCase()).toContain("arithmetic");
    expect(FULL_PLANNER_ADDS.length).toBeGreaterThanOrEqual(4);
  });

  it("#223 — epfNote speaks only when hasEpf is true, and says nothing otherwise", () => {
    expect(epfNote(true)).not.toBe("");
    expect(epfNote(true).toLowerCase()).toContain("epf");
    expect(epfNote(false)).toBe("");
  });
});

describe("the spending sentence follows from what was typed", () => {
  const base = { ...explainer, withdrawalTaxAnnual: 0, annualExpensesToday: 40_07_000, targetAge: 50 };

  it("shows today's total in its two parts and names the later figure's age", () => {
    const step = howWeGotThis({ ...base, spendTodayAnnual: 39_00_000, unaccountedAnnual: 17_40_000 })[0];
    expect(step).toContain("You spend ₹39.00 L a year today.");
    expect(step).toContain("₹21.60 L you typed and ₹17.40 L of take-home you did not account for");
    expect(step).toContain("At age 50 we count ₹40.07 L a year in today's money");
  });

  it("says one figure when nothing differs", () => {
    const step = howWeGotThis({ ...base, spendTodayAnnual: 40_07_000 })[0];
    expect(step).toContain("You spend ₹40.07 L a year today. To draw that");
    expect(step).not.toContain("At age");
  });
});

describe("PF in the investing figure", () => {
  it("names what is left out, and adds up the same figures", () => {
    const line = sanityLine(115_000, 30_000, 120_000, 0, 18_000);
    expect(line).toContain("plus investing outside PF (about");
    const warn = overCommitmentWarning(115_000, 30_000, 120_000, 0, 18_000);
    expect(warn).toContain("investing outside PF (about");
    expect(warn).toContain(formatINRCompact(127_000));
  });

  it("says when the PF alone is above what was typed", () => {
    expect(pfAboveSipNote(5_000, 18_000)).toContain("we count the PF");
    expect(pfAboveSipNote(30_000, 18_000)).toBe("");
    expect(pfAboveSipNote(0, 18_000)).toBe("");
  });
});

describe("howWeGotThis — goals due before the stop", () => {
  const due = { ...explainer, goalsPaidBeforeReal: 20_00_000 };
  it("says savings pay them only when they can", () => {
    expect(howWeGotThis(due)[1]).toContain("Your savings pay them on the way");
    const short = howWeGotThis({ ...due, unpaidGoal: { label: "College", shortToday: 5_00_000 } })[1];
    expect(short).toContain("do not fully cover College");
    expect(short).not.toContain("savings pay them");
  });
});
