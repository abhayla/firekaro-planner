import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "./household";

describe("removeMember", () => {
  beforeEach(() => setActivePinia(createPinia()));

  function twoEarners() {
    const store = useHouseholdStore();
    for (const id of ["a", "b"]) {
      store.addMember({ id, name: id, dateOfBirth: "1990-01-01", role: "ADULT", salary: { annualCTC: 12_00_000 } } as never);
    }
    store.autoFlowSalaryToEPF();
    for (const i of store.data.investments) i.value = i.ownerId === "a" ? 1_00_000 : 4_00_000;
    store.addInsurance({ type: "Life", insuredPersonId: "b", provider: "x", sumAssured: 1_00_00_000, annualPremium: 12_000 } as never);
    return store;
  }

  it("keeps the PF money and stops the monthly payment that ended with the salary", () => {
    const store = twoEarners();
    const own = store.data.investments.find((i) => i.ownerId === "a")!.monthlyContribution;
    store.removeMember("b");
    const pf = store.data.investments.filter((i) => i.type === "EPF_VPF");
    expect(pf).toHaveLength(1);
    expect(pf[0]).toMatchObject({ ownerId: "a", value: 5_00_000, monthlyContribution: own });
  });

  it("does not count the removed person's life cover as the other adult's", () => {
    const store = twoEarners();
    store.removeMember("b");
    expect(store.data.insurance[0]!.insuredPersonId).toBe("b");
  });

  it("keeps the money when the other adult has no PF", () => {
    const store = twoEarners();
    store.data.investments = store.data.investments.filter((i) => i.ownerId === "b");
    store.data.members.find((m) => m.id === "a")!.salary!.hasEpf = false;
    store.removeMember("b");
    store.autoFlowSalaryToEPF();
    expect(store.data.investments[0]).toMatchObject({ value: 4_00_000, monthlyContribution: 0 });
  });

  it("moves the row with no payment when the other adult has no PF", () => {
    const store = twoEarners();
    store.data.investments = store.data.investments.filter((i) => i.ownerId === "b");
    store.removeMember("b");
    expect(store.data.investments[0]).toMatchObject({ ownerId: "a", value: 4_00_000, monthlyContribution: 0 });
  });
});
