/**
 * derive() works some values out on first use. A computed that keeps its result has to read them
 * while it runs (readNow), or editing an input only they use would leave old figures on screen.
 */
import { setActivePinia, createPinia } from "pinia";
import { computed, reactive } from "vue";
import { beforeEach, describe, expect, it } from "vitest";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { derive, readNow } from "@/lib/derive";
import { loadVermasSeed } from "@/seeds/vermas";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

describe("member figures follow an edit", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('toggling "shared with spouse" on a loan changes the members\' figures', () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadVermasSeed(h, a, "2025-26");
    const data = reactive(JSON.parse(JSON.stringify(h.data)) as typeof h.data);
    const result = computed(() => readNow(derive(data, a.values, LENS, { currentYear: 2026 })));
    const figures = computed(() => JSON.stringify(result.value.individualFireByMember));
    const before = figures.value;
    data.liabilities[1].isSharedWithSpouse = !data.liabilities[1].isSharedWithSpouse;
    expect(figures.value).not.toBe(before);
  });
});
