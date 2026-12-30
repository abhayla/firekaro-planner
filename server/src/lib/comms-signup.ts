import { prisma } from "./prisma";
import { alreadySent } from "./comms-repo";
import { triggerWelcome } from "./whatsapp-triggers";
import { logger } from "./logger";
import { notifyOwner } from "./owner-notify";

/**
 * Signup side-effects: when a new FireKaro user is created (Better Auth
 * databaseHooks.user.create.after), seed a default WhatsApp consent row (marketing
 * OFF — DPDP opt-in is explicit). Best-effort — a DB hiccup must NEVER break the signup flow.
 *
 * Nothing is copied to the company Zoho CRM here: that waits until users can clearly consent
 * (decided 2026-12-24). The client and mapping (zoho-*.ts) are kept for that consent step.
 */

export interface NewUser {
  id: string;
  email?: string | null;
  name?: string | null;
}

export interface SignupDeps {
  createDefaultConsent: (userId: string) => Promise<void>;
}

function defaultDeps(): SignupDeps {
  return {
    createDefaultConsent: async (userId) => {
      await prisma.commsConsent.upsert({
        where: { userId_channel: { userId, channel: "whatsapp" } },
        create: { userId, channel: "whatsapp", marketingOptIn: false },
        update: {},
      });
    },
  };
}

/**
 * Welcome-on-consent (D3): the welcome WhatsApp fires when a number is FIRST saved
 * with an un-revoked consent — NOT at OAuth signup (no number exists then). Pure
 * decision + send, deps-injectable for unit testing. Idempotent via the "welcome"
 * dedupe key (alreadySent). Best-effort — the caller must not let it break the
 * consent PUT response.
 */
export interface WelcomeTarget {
  userId: string;
  whatsappNumber: string | null;
  revoked: boolean;
  firstName: string;
}

export interface WelcomeDeps {
  alreadyWelcomed: (userId: string) => Promise<boolean>;
  fireWelcome: (t: { userId: string; toNumber: string; firstName: string }) => Promise<{ sent: boolean; reason: string }>;
}

function defaultWelcomeDeps(): WelcomeDeps {
  return {
    alreadyWelcomed: (userId) => alreadySent(userId, "welcome"),
    fireWelcome: (t) => triggerWelcome(t).then((r) => ({ sent: r.sent, reason: r.reason })),
  };
}

export async function maybeSendWelcome(
  target: WelcomeTarget,
  depsOverride: Partial<WelcomeDeps> = {},
): Promise<{ fired: boolean; reason: string }> {
  const deps = { ...defaultWelcomeDeps(), ...depsOverride };
  if (!target.whatsappNumber || target.revoked) return { fired: false, reason: "no-number-or-revoked" };
  if (await deps.alreadyWelcomed(target.userId)) return { fired: false, reason: "already-welcomed" };
  const r = await deps.fireWelcome({
    userId: target.userId,
    toNumber: target.whatsappNumber,
    firstName: target.firstName,
  });
  return { fired: r.sent, reason: r.reason };
}

export async function onUserCreated(
  user: NewUser,
  depsOverride: Partial<SignupDeps> = {},
): Promise<void> {
  const deps = { ...defaultDeps(), ...depsOverride };

  // Owner joy-ping: a real new user signed up (the early-stage signal worth
  // watching per-event). Fire-and-forget; unique dedupeKey so every signup pings.
  // DPDP: the email (PII) is only included when NOTIFIER_OWNER_PII=true — by
  // default the alert carries no user PII across the service boundary.
  notifyOwner("P1", "New FireKaro signup", {
    type: "signup",
    body: process.env.NOTIFIER_OWNER_PII === "true" ? (user.email ?? user.name ?? "(no email)") : "A new user signed up.",
    dedupeKey: `signup:${user.id}`,
  });

  try {
    await deps.createDefaultConsent(user.id);
  } catch (e) {
    logger.warn({ err: e instanceof Error ? e.message : String(e) }, "default consent seed failed");
  }
}
