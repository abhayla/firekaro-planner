import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "@/lib/derive";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";

const DEFAULT_PRODUCT_LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

describe("two adults' NPS in the member view", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("locks each account by its own holder's rule, not a household blend", () => {
    loadSeed("sharmas");
    const household = useHouseholdStore();
    const assumptions = useAssumptionsStore();
    const [a, b] = household.data.members.filter((m) => m.role === "ADULT");
    const nps = (id: string, ownerId: string, value: number) =>
      ({ id, type: "NPS", label: "NPS", value, ownerId, monthlyContribution: 0 }) as never;
    household.data.investments = [
      ...household.data.investments.filter((i) => i.type !== "NPS"),
      nps("big", a.id, 20_000_000),
      nps("small", b.id, 300_000),
    ];
    const k = derive(household.data, assumptions.values, DEFAULT_PRODUCT_LENS);
    const of = (id: string) => k.individualFireByMember.find((r) => r.memberId === id)!;
    const lockedShare = (id: string, balance: number) =>
      (of(id).attributableCorpus - of(id).usableCorpus) / balance;
    expect(lockedShare(a.id, 20_000_000)).toBeGreaterThan(0.15);
    expect(lockedShare(b.id, 300_000)).toBeLessThan(lockedShare(a.id, 20_000_000));
  });
});
