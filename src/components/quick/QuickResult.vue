<script setup lang="ts">
/**
 * T-378 (QN-1 result + QN-4) — what the express path shows once the ten cards are answered.
 *
 * The headline, the need / have / gap / do-this tiles, the retirement-age slider and the gut-feel
 * line are NOT re-implemented here: this screen renders the very same `<FireHero />` the dashboard
 * shows (T-377). That is what makes "the quick result and the dashboard agree" true by construction
 * rather than by a test (rule 26) — there is exactly one hero in the product.
 *
 * The lever card ("how to get there — pick your moves", QN-5 / T-379) is `<LeverPicker />` — the
 * same component the dashboard's AccelerationCard embeds, driven by the same session-only
 * `ui.whatIfLevers`, so a move switched on here is still on in the full planner.
 */
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import FireHero from "@/components/dashboard/FireHero.vue";
import QuickExplainer from "@/components/quick/QuickExplainer.vue";
import LeverPicker from "@/components/quick/LeverPicker.vue";
import QuickSpendLine from "@/components/quick/QuickSpendLine.vue";
import { useFireDerive } from "@/lib/useFireDerive";
import IncomeTodayCard from "@/components/dashboard/IncomeTodayCard.vue";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { useAssumptionsStore } from "@/stores/assumptions";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import {
  FULL_PLANNER_ADDS,
  quickPortfolioCaveat,
  overCommitmentWarning,
  pfAboveSipNote,
} from "@/lib/quick-number-copy";
import { formatINRCompact } from "@/lib/formatters";
import type { QuickAnswers } from "@/types/quick-number";
import {
  buildShareUrl,
  shareText,
  shareOgTitle,
  SHARE_OG_DESCRIPTION,
} from "@/lib/quick-share";
import { quickShares, quickSpending, quickPfFromPay } from "@/lib/quick-number";
import { getAuthProvider } from "@/lib/auth-provider";
import { isSharedPreview } from "@/lib/shared-preview";

const props = defineProps<{ answers: QuickAnswers }>();
defineEmits<{ (e: "edit"): void; (e: "spend", monthly: number): void }>();

const fire = useFireDerive();
const h = useHouseholdStore();
const ui = useUiStore();

const req = computed(() => fire.requiredContribution.value);
const portfolioCaveat = computed(() => quickPortfolioCaveat(props.answers.debtSharePercent ?? 0, props.answers.depositSharePercent ?? 0));

const assumptions = useAssumptionsStore();
// With spending fixed the recorded salary can be below the real one, so its PF is not quoted.
const bookedPf = computed(() =>
  props.answers.spendFixed && (props.answers.income ?? 0) > 0
    ? quickPfFromPay(props.answers, assumptions.values, h.data)
    : (h.data.investments.find((i) => i.type === "EPF_VPF" && i.ownerId === "quick-self")?.monthlyContribution ?? 0),
);
const pfAboveSip = computed(() => pfAboveSipNote(props.answers.sip ?? 0, bookedPf.value));

const spending = computed(() => quickSpending(h.data, props.answers, assumptions.values));

// T-378C F3 — the over-commitment guard was architecturally dead in the forward flow (it only
// rendered on card 3, before the SIP and EMI were known). By the result screen all three answers
// are locked in, so this is where the guard can actually fire.
const overCommitted = computed(() => {
  const q = props.answers;
  return overCommitmentWarning(
    q.spend ?? 0,
    q.sip ?? 0,
    q.income ?? 0,
    q.hasLoan ? (q.emi ?? 0) : 0,
    bookedPf.value,
  );
});

/**
 * "What you'll have vs what you'll need · today's rupees" — six sampled retirement ages, each a full
 * solver run through `derive()`. Six (not one per year) is deliberate: each point costs a kernel
 * bisection, and the shape of the two curves is the message, not the resolution.
 */
const CHART_POINTS = 6;
const chart = computed(() => {
  const anchor = req.value.anchorAgeUsed;
  const target = fire.heroTargetAge.value;
  // T-378C finding F5: the window used to clamp its start to `target - 6`, cutting the whole
  // accumulation run-up (current age -> target) off-canvas and flattening the "have" line the
  // explainer had just talked about. Start at the user's actual current age instead.
  const from = anchor;
  const to = Math.max(from + 5, target + 6);
  // QN-5: the curves are drawn on the SAME lever-applied inputs the hero solves on, so a
  // switched-on move bends the "have" line the user is looking at (rule 26 — one plan on screen).
  const plan = fire.activePlan.value;
  const lens = fire.solverLens.value;
  const step = (to - from) / (CHART_POINTS - 1);
  const points = Array.from({ length: CHART_POINTS }, (_, i) => {
    const age = Math.round(from + i * step);
    const r = requiredMonthlyContributionFor({
      snapshot: plan.snapshot,
      assumptions: plan.assumptions,
      lens,
      targetAge: age,
      extraContributionSegments: plan.extraSegments,
      solve: false, // the chart draws need + have only — no bisection per sampled age
    });
    return { age, need: Math.max(0, r.needReal), have: Math.max(0, r.haveAtTargetReal) };
  });
  const max = Math.max(1, ...points.map((p) => Math.max(p.need, p.have)));
  const W = 600;
  const H = 170;
  const P = 24;
  const x = (i: number) => P + (i / (CHART_POINTS - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const line = (k: "need" | "have") =>
    points.map((p, i) => `${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const targetIndex = points.reduce(
    (best, p, i) => (Math.abs(p.age - target) < Math.abs(points[best].age - target) ? i : best),
    0,
  );
  return {
    points,
    need: line("need"),
    have: line("have"),
    targetX: x(targetIndex),
    first: points[0].age,
    last: points[points.length - 1].age,
    W,
    H,
    P,
  };
});

const showChart = computed(() => req.value.hasTarget && req.value.needReal > 0);

const answerRows = computed(() => {
  const q = props.answers;
  const money = (v: number | undefined) => (v && v > 0 ? formatINRCompact(v) : "—");
  return [
    ["Gut feel", money(q.guess)],
    ["Age → retire at", `${q.age} → ${q.targetAge}`],
    ["Spend / month (excl. EMI)", money(q.spend)],
    ["Take-home / month", money(q.income)],
    ["All investments", money(q.corpus)],
    ["— of which PF / PPF / NPS", quickShares(q).debt ? `${quickShares(q).debt}%` : "—"],
    ["— of which bank FDs / RDs", quickShares(q).deposits ? `${quickShares(q).deposits}%` : "—"],
    ["Spouse investments", q.includeSpouse ? money(q.spouseCorpus) : "—"],
    ["Investing / month", money(q.sip)],
    ["Kids", q.kids ? `${q.kids} · age ${q.kidsAge ?? 0}` : "—"],
    [
      "Education · post-grad · weddings",
      `${money(q.education)} · ${money(q.postgrad)} · ${money(q.wedding)}`,
    ],
    ["Big purchase", q.includeHouse ? money(q.house) : "—"],
    [
      "Home loan",
      q.hasLoan && q.emi
        ? `${money(q.emi)}/mo @ ${((q.loanRate ?? 0) * 100).toFixed(1)}%, ${q.loanYearsLeft ?? 0} yrs`
        : "—",
    ],
  ] as const;
});

/* ------------------------------------------------------------------ #187 share ---------------- */

/** The FIRE age the share copy quotes — the SAME number the hero renders (one source, rule 26). */
const fireAge = computed(() => fire.heroHeadline.value.fireAge);
const shareUrl = computed(() =>
  typeof window === "undefined" ? "" : buildShareUrl(props.answers, window.location.origin),
);
/** "" = nothing said yet; set to the outcome of the last share attempt so the user always knows. */
const shareStatus = ref("");
// A shared result saves nothing, so it offers no saving and no hand-over to the planner.
const preview = isSharedPreview();
const signedOut = computed(() => !getAuthProvider().isAuthenticated());

/**
 * Share on mobile via the OS sheet; fall back to the clipboard on desktop. Both outcomes are
 * REPORTED — a silent "nothing happened" after pressing Share is the failure mode to avoid. A
 * user who dismisses the OS sheet gets no message (that is not an error).
 */
async function onShare() {
  const url = shareUrl.value;
  if (!url) return;
  const text = shareText(fireAge.value, fire.dateCondition.value?.needs);
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
  if (typeof nav.share === "function") {
    try {
      await nav.share({ title: shareOgTitle(fireAge.value, fire.dateCondition.value?.needs), text, url });
      shareStatus.value = "";
      return;
    } catch (err) {
      // AbortError = the user dismissed the sheet; anything else falls through to the clipboard.
      if ((err as DOMException)?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    shareStatus.value = "Link copied — paste it anywhere.";
  } catch {
    shareStatus.value = "Could not copy automatically — the link is in the box below.";
  }
}

/**
 * Stamp the Open-Graph tags for THIS result onto the live DOM.
 *
 * SPA LIMIT, stated rather than hidden: a crawler fetching /quick gets the STATIC index.html and
 * never runs this script, so a link preview shows the generic site card, not the per-result one.
 * True per-result previews need server-side rendering of the OG tags — out of scope for #187.
 * This still helps anything that renders after JS (in-app webviews, the tab title, a11y).
 */
function setMeta(property: string, content: string) {
  if (typeof document === "undefined") return;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("property", property);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function applyOgTags() {
  setMeta("og:title", shareOgTitle(fireAge.value, fire.dateCondition.value?.needs));
  setMeta("og:description", SHARE_OG_DESCRIPTION);
  if (shareUrl.value) setMeta("og:url", shareUrl.value);
  if (typeof document !== "undefined") document.title = shareOgTitle(fireAge.value, fire.dateCondition.value?.needs);
}

onMounted(applyOgTags);
watch(fireAge, applyOgTags);
</script>

<template>
  <div class="quick-result" data-testid="quick-result">
    <v-alert
      v-if="overCommitted"
      type="warning"
      variant="tonal"
      density="comfortable"
      class="mb-4"
      data-testid="quick-overcommit-warning"
    >
      {{ overCommitted }}
    </v-alert>
    <v-alert
      v-if="pfAboveSip"
      type="info"
      variant="tonal"
      density="comfortable"
      class="mb-4"
      data-testid="quick-result-pf-above-sip"
    >
      {{ pfAboveSip }}
    </v-alert>

    <QuickSpendLine
      :monthly="spending.monthly"
      :extra="spending.extra"
      :added="spending.added"
      :leftover="spending.leftover"
      :fixed="answers.spendFixed === true"
      @change="$emit('spend', $event - spending.added)"
    />

    <div class="result-grid">
      <div class="hero">
        <FireHero />
      </div>

      <IncomeTodayCard class="mb-4" />

      <!-- The express path collapses every holding into one equity line to stay at ten cards. That
           makes the projection optimistic for anyone holding PF/PPF/FD money, so it is stated on
           the screen rather than buried (FinTech review HIGH 3/4). -->
      <v-alert
        type="info"
        variant="tonal"
        density="comfortable"
        class="mb-4"
        data-testid="quick-portfolio-caveat"
      >
        {{ portfolioCaveat }}
      </v-alert>

      <QuickExplainer />

      <v-card v-if="showChart" variant="outlined" class="pa-6 mt-4" data-testid="quick-chart-card">
        <h3 class="text-subtitle-1 font-weight-bold font-display mb-3">
          What you'll have vs what you'll need · today's rupees
        </h3>
        <!-- ADR-0006: the need line SLOPES UP. Both series come from the same solver run per
             sampled age (`r.needReal` / `r.haveAtTargetReal`), so the rise is the kernel's own
             target drift — your spending basket outrunning general CPI — not a drawing choice. -->
        <p class="text-caption text-medium-emphasis mb-2" data-testid="quick-chart-frame-note">
          Both lines are in today's rupees. Retiring later needs a smaller pot — fewer years to
          fund — though your spending basket, growing a little faster than general inflation,
          keeps the need from falling as much as you'd expect.
        </p>
        <svg
          class="quick-chart"
          :viewBox="`0 0 ${chart.W} ${chart.H}`"
          preserveAspectRatio="none"
          role="img"
          aria-label="Projected corpus against the FIRE number, by retirement age"
        >
          <polyline :points="chart.need" fill="none" stroke="#b45309" stroke-width="2.5" />
          <polyline :points="chart.have" fill="none" stroke="#2F5BFF" stroke-width="2.5" />
          <line
            :x1="chart.targetX"
            :x2="chart.targetX"
            :y1="chart.P"
            :y2="chart.H - chart.P"
            stroke="#8f9dbd"
            stroke-dasharray="4 4"
          />
        </svg>
        <div class="text-caption text-medium-emphasis d-flex justify-space-between">
          <span>age {{ chart.first }}</span>
          <span>
            <span style="color: #2f5bff">■</span> have ·
            <span style="color: #b45309">■</span> need · dashed = your target
          </span>
          <span>age {{ chart.last }}</span>
        </div>
      </v-card>

      <!-- QN-5 (T-379): the "how to get there" moves — re-solves the hero above live. -->
      <LeverPicker />

      <v-card variant="outlined" class="pa-6 mt-4">
        <h3 class="text-subtitle-1 font-weight-bold font-display mb-3">What the full planner adds</h3>
        <ul class="quick-result__list">
          <li v-for="(line, i) in FULL_PLANNER_ADDS" :key="i" class="text-body-2 mb-2">{{ line }}</li>
        </ul>
      </v-card>

      <v-card variant="outlined" class="pa-4 mt-4">
        <v-expansion-panels variant="accordion" flat>
          <v-expansion-panel data-testid="quick-answers-panel">
            <v-expansion-panel-title>Your answers — tap to change</v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="quick-result__rows">
                <template v-for="[k, v] in answerRows" :key="k">
                  <span class="text-body-2 text-medium-emphasis">{{ k }}</span>
                  <b class="text-body-2 text-currency">{{ v }}</b>
                </template>
              </div>
              <v-btn
                variant="outlined"
                class="mt-4"
                data-testid="quick-edit-answers"
                @click="$emit('edit')"
              >
                Edit answers
              </v-btn>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-card>

      <!-- #187 — share the number, and (for a signed-out visitor) the sign-up handoff. -->
      <v-card variant="outlined" class="pa-6 mt-4" data-testid="quick-share-card">
        <h3 class="text-subtitle-1 font-weight-bold font-display mb-1">Share your number</h3>
        <p class="text-body-2 text-medium-emphasis mb-4">
          Whoever opens the link sees this same result — no account needed.
        </p>
        <div class="d-flex flex-wrap ga-2 align-center">
          <v-btn
            color="fire-orange"
            variant="flat"
            prepend-icon="mdi-share-variant"
            data-testid="quick-share-button"
            @click="onShare"
          >
            Share your number
          </v-btn>
          <v-btn
            v-if="signedOut && !preview"
            color="primary"
            variant="flat"
            :to="{ name: 'login' }"
            data-testid="quick-save-plan"
          >
            Save this plan
          </v-btn>
        </div>
        <p
          v-if="shareStatus"
          class="text-caption mt-3"
          role="status"
          data-testid="quick-share-status"
        >
          {{ shareStatus }}
        </p>
        <v-text-field
          :model-value="shareUrl"
          label="Your link"
          variant="outlined"
          density="compact"
          hide-details
          readonly
          class="mt-4"
          data-testid="quick-share-url"
        />
        <p v-if="signedOut && !preview" class="text-caption text-medium-emphasis mt-3" data-testid="quick-save-hint">
          Your answers are saved in this browser only. Sign in and they carry straight into the full
          planner.
        </p>
      </v-card>

      <v-card v-if="!preview" variant="outlined" class="pa-6 mt-4 quick-result__cta">
      <div>
        <b>Happy with the shape?</b>
        <div class="text-caption text-medium-emphasis">
          Refine income, investments, insurance and taxes in the full planner. Your answers carry over.
        </div>
      </div>
      <v-btn
        color="primary"
        variant="flat"
        :to="signedOut ? { name: 'login' } : { name: 'fire-dashboard' }"
        data-testid="quick-open-planner"
      >
        {{ signedOut ? "Sign in to open the planner" : "Open full planner" }}
        <v-icon icon="mdi-arrow-right" class="ml-1" />
      </v-btn>
      </v-card>

      <div v-if="!preview" class="text-center mt-4 quick-result__refine">
        <RouterLink class="text-caption" :to="{ name: 'wizard', params: { step: 'profile' } }">
          Refine your plan in the seven-step wizard
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.quick-chart {
  width: 100%;
  height: 170px;
}
.quick-result__list {
  padding-left: 1.1rem;
}
.quick-result__rows {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 14px;
}
.quick-result__cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

/*
 * T-378C finding F4 — design SSOT (option-c-merged.html) pins a two-column desktop layout at
 * >=1024px: `#result{display:grid;grid-template-columns:1.15fr 1fr;gap:16px;align-items:start}`
 * with the hero spanning the full height of the right column's content. Below 1024px this block
 * has no effect and the result stays a single column (unchanged from before this fix).
 */
@media (min-width: 1024px) {
  .result-grid {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    gap: 16px;
    align-items: start;
  }
  .result-grid .hero {
    grid-column: 1;
    /* Span the full height of the grid so everything else flows in column 2. */
    grid-row: 1 / -1;
  }
  .result-grid > :not(.hero) {
    grid-column: 2;
  }
}
</style>
