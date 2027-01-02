/**
 * The two money totals, worked out in one place so every screen that shows either one shows the same
 * figure under the same name. Both follow "Viewing as".
 *
 * `allYouOwn` is every holding, home included. `usable` is the money the FIRE plan counts: not the
 * home, and (household view) not the NPS pension share or the tax on the NPS lump.
 */
import { isAskedProperty, isSpendable } from "@/lib/let-property";
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { isAdultRole } from "@/types/household";
import { formatINRCompact } from "@/lib/formatters";

export const ALL_YOU_OWN = "All you own";
export const USABLE = "Usable for retirement";

/** What is left out for NPS: any pension share and any tax, not the whole balance. */
export function npsLeftOut(npsLocked: number, nps: number): string {
  return npsLocked <= nps
    ? `${formatINRCompact(npsLocked)} of your ${formatINRCompact(nps)} NPS (kept back for a pension or for tax)`
    : `${formatINRCompact(npsLocked)} of locked money and tax`;
}

export function useMoneyTotals() {
  const fire = useFireDerive();
  const household = useHouseholdStore();
  const ui = useUiStore();

  return computed(() => {
    const mf = fire.memberFinancials.value;
    const adult = mf.isMemberView
      ? fire.individualFireByMember.value.find((r) => r.memberId === ui.viewingMemberId)
      : undefined;
    const allYouOwn = mf.totalAssets;
    const usable = adult ? adult.attributableCorpus : fire.fireWithdrawableCorpus.value;
    const home = mf.scopedInvestments
      .filter((i) => i.type === "RealEstate" && i.realEstateRole === "PrimaryResidence")
      .reduce((s, i) => s + i.value, 0);
    const adults = new Set(household.data.members.filter((m) => isAdultRole(m.role)).map((m) => m.id));
    const assumed = fire.propertyAssumed.value ?? "Sell";
    const otherThanHome = mf.scopedInvestments.filter(isAskedProperty);
    const sum = (rows: typeof otherThanHome) => rows.reduce((s, i) => s + i.value, 0);
    const keptProperty = sum(otherThanHome.filter((i) => !isSpendable(i, assumed)));
    return {
      isMemberView: mf.isMemberView,
      allYouOwn,
      usable,
      home,
      /** Property other than the home: counted as usable, but only once it is sold. */
      otherProperty: sum(otherThanHome) - keptProperty,
      /** Property kept for its rent: owned, and not money to spend. */
      keptProperty,
      // A person's own figure does not take the NPS lock off, so there is nothing to name there.
      npsLocked: adult ? 0 : Math.max(0, allYouOwn - home - keptProperty - usable),
      nps: mf.scopedInvestments.filter((i) => i.type === "NPS").reduce((s, i) => s + i.value, 0),
      holdsNps: mf.scopedInvestments.some((i) => i.type === "NPS" && i.value > 0),
      /** Money in a child's (or other dependant's) name: in the household total, in no adult's view. */
      dependantsOwn: household.data.investments
        .filter((i) => i.ownerId !== "Joint" && !adults.has(i.ownerId))
        .reduce((s, i) => s + i.value, 0),
      loans: mf.totalLiabilities,
      netWorth: mf.netWorth,
    };
  });
}
