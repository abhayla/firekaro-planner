import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { esopCountedValue } from "@/lib/esop-tax";
import { setAdapter } from "@/lib/storage-adapter";
import { useHouseholdStore } from "@/stores/household";

describe("ESOP value counted", () => {
  beforeEach(() => {
    setAdapter(null);
    setActivePinia(createPinia());
  });
  const grant = { totalGrantValue: 5_000_000, vestedPercent: 100 };

  it("is the gain over the exercise price after tax, for options", () => {
    // 50 lakh at a share value of 100 with an exercise price of 40: 30 lakh gain, 20.64 lakh after tax.
    expect(esopCountedValue({ ...grant, exercisePrice: 40, fmvAtVest: 100 })).toBe(2_064_000);
  });

  it("is nothing when the options are under water, and in full with no exercise price", () => {
    expect(esopCountedValue({ ...grant, exercisePrice: 120, fmvAtVest: 100 })).toBe(0);
    expect(esopCountedValue(grant)).toBe(5_000_000);
  });

  it("corrects a holding saved at its full value when loaded", () => {
    const saved = { investments: [{ id: "e", type: "ESOP", value: 5_000_000, ownerId: "a", ...grant, exercisePrice: 40, fmvAtVest: 100 }] };
    setAdapter({ get: (key: string) => (key === "household" ? saved : null), set: () => {}, remove: () => {}, clearForCurrentUser: () => {} } as never);
    const store = useHouseholdStore();
    store.hydrate();
    expect(store.data.investments[0]!.value).toBe(2_064_000);
  });

  it("is applied when a holding is added or edited", () => {
    const store = useHouseholdStore();
    const row = store.addInvestment({ type: "ESOP", value: 5_000_000, ownerId: "a", ...grant, exercisePrice: 40, fmvAtVest: 100 });
    expect(row.value).toBe(2_064_000);
    store.updateInvestment(row.id, { vestedPercent: 50 });
    expect(store.data.investments[0]!.value).toBe(1_032_000);
    store.updateInvestment(row.id, { exercisePrice: undefined });
    expect(store.data.investments[0]!.value).toBe(2_500_000);
  });
});
