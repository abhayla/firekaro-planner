/**
 * derive() works some values out on first use. Inside the composable they must still be read while
 * the computed is running, or editing an input only they use would leave them showing old figures.
 */
import { setActivePinia, createPinia } from "pinia";
import { beforeEach, describe, expect, it } from "vitest";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { loadVermasSeed } from "@/seeds/vermas";

describe("member figures follow an edit", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('toggling "shared with spouse" on a loan moves a member\'s figure', () => {
    const h = useHouseholdStore();
    loadVermasSeed(h, useAssumptionsStore(), "2025-26");
    const loan = h.data.liabilities[0];
    useUiStore().viewingMemberId = h.data.members[0].id;
    const fire = useFireDerive();
    const before = fire.lensedTotalLiabilitiesValue.value;
    loan.isSharedWithSpouse = !loan.isSharedWithSpouse;
    expect(fire.lensedTotalLiabilitiesValue.value).not.toBe(before);
  });
});
