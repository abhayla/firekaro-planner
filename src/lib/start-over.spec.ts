import { describe, expect, it } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { hasEntries } from "./start-over";

describe("hasEntries", () => {
  it("is false for a new household and true once anything is entered", () => {
    setActivePinia(createPinia());
    const store = useHouseholdStore();
    expect(hasEntries(store.data)).toBe(false);
    store.addInvestment({ type: "FD", value: 1, ownerId: "Joint" });
    expect(hasEntries(store.data)).toBe(true);
  });
});
