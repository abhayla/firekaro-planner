import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { onUserCreated, maybeSendWelcome, type SignupDeps, type WelcomeDeps } from "./comms-signup";

/**
 * Signup side-effects — seeds consent, is fail-safe (never throws: signup must not break), and
 * copies nothing to the company CRM without consent.
 */

const user = { id: "u1", email: "a@b.com", name: "Arjun Kumar" };

describe("onUserCreated", () => {
  it("seeds default consent", async () => {
    const d: SignupDeps = { createDefaultConsent: vi.fn(async () => {}) };
    await onUserCreated(user, d);
    expect(d.createDefaultConsent).toHaveBeenCalledWith("u1");
  });

  it("does NOT throw when consent seeding fails", async () => {
    const d: SignupDeps = {
      createDefaultConsent: vi.fn(async () => {
        throw new Error("db down");
      }),
    };
    await expect(onUserCreated(user, d)).resolves.toBeUndefined();
  });

  it("does not send a new user's details to the CRM", () => {
    const source = readFileSync(new URL("./comms-signup.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from "\.\/zoho/);
  });
});

describe("maybeSendWelcome (D3)", () => {
  function wdeps(over: Partial<WelcomeDeps> = {}): WelcomeDeps {
    return {
      alreadyWelcomed: vi.fn(async () => false),
      fireWelcome: vi.fn(async () => ({ sent: true, reason: "sent" })),
      ...over,
    };
  }
  const target = { userId: "u1", whatsappNumber: "919999900001", revoked: false, firstName: "Abhay" };

  it("fires the welcome the first time a number is saved with un-revoked consent", async () => {
    const d = wdeps();
    const r = await maybeSendWelcome(target, d);
    expect(r).toEqual({ fired: true, reason: "sent" });
    expect(d.fireWelcome).toHaveBeenCalledWith({ userId: "u1", toNumber: "919999900001", firstName: "Abhay" });
  });

  it("does NOT fire when there is no number", async () => {
    const d = wdeps();
    const r = await maybeSendWelcome({ ...target, whatsappNumber: null }, d);
    expect(r.fired).toBe(false);
    expect(d.fireWelcome).not.toHaveBeenCalled();
  });

  it("does NOT fire when consent is revoked", async () => {
    const d = wdeps();
    const r = await maybeSendWelcome({ ...target, revoked: true }, d);
    expect(r.fired).toBe(false);
    expect(d.fireWelcome).not.toHaveBeenCalled();
  });

  it("does NOT fire again when already welcomed (idempotent)", async () => {
    const d = wdeps({ alreadyWelcomed: vi.fn(async () => true) });
    const r = await maybeSendWelcome(target, d);
    expect(r).toEqual({ fired: false, reason: "already-welcomed" });
    expect(d.fireWelcome).not.toHaveBeenCalled();
  });
});
