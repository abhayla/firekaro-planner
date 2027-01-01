import { it, vi } from "vitest";
import fs from "fs";
import { applyQuickAnswers } from "@/lib/quick-number";
import { emptyHousehold } from "@/stores/household";
import { derive } from "@/lib/derive";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { DEFAULT_ASSUMPTIONS as A } from "@/types/assumptions";
it("measure", () => {
  vi.setSystemTime(new Date("2027-01-01T12:00:00"));
  const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-01" };
  const cases = JSON.parse(fs.readFileSync("/tmp/scan-engine/cases.json", "utf8"));
  const out: any[] = [];
  for (const c of cases) {
    const h = applyQuickAnswers(emptyHousehold(), c.answers ?? c, { now: new Date() }).household;
    const k = derive(h, A, lens, { currentYear: 2027 });
    let m: any = { steadyRunsOutAge: null, badStartRunsOutAge: null, status: "no-date" };
    if (k.householdFireAge != null)
      m = howLongMoneyLasts(moneyAtStop({ snapshot: h, assumptions: A, lens, stopAge: k.householdFireAge, currentYear: 2027 }));
    out.push([k.householdFireAge, m.steadyRunsOutAge, m.badStartRunsOutAge, Math.round(k.fireNumber), m.status, k.anchorAge, k.planToAge]);
  }
  fs.writeFileSync(process.env.OUT!, JSON.stringify(out));
}, 900000);
