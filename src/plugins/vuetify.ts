import "vuetify/styles";
import "@mdi/font/css/materialdesignicons.css";
import { createVuetify } from "vuetify";

// ProjectionLab-inspired light theme. Q10.1 (v3): dark mode removed entirely — the demo
// is light-only. Single theme definition keeps the visual identity uniform.
export default createVuetify({
  theme: {
    defaultTheme: "light",
    themes: {
      light: {
        dark: false,
        colors: {
          primary: "#1550d8",
          "primary-darken-1": "#1442c4",
          "primary-lighten-1": "#2f7bff",
          secondary: "#0b6e6a",
          "secondary-darken-1": "#085552",
          // Status colours double as text on white, so each one clears 4.5:1.
          success: "#047857",
          "success-darken-1": "#046c4e",
          warning: "#a85400",
          "warning-darken-1": "#9a4a00",
          error: "#c81e3a",
          "error-darken-1": "#a3152d",
          info: "#1565d8",
          "info-darken-1": "#1442c4",
          background: "#f5f9ff",
          surface: "#ffffff",
          "surface-variant": "#eaf2ff",
          "surface-light": "#f8fbff",
          "on-surface": "#0b1b3f",
          "on-surface-variant": "#0b1b3f",
          "on-background": "#0b1b3f",
          // The FIRE action colour. Blue since Version 3 (the name is kept for its many callers).
          "fire-orange": "#1442c4",
          "fire-green": "#047857",
          "fire-blue": "#1550d8",
          "fire-gold": "#ffb020",
        },
      },
    },
  },
  icons: {
    defaultSet: "mdi",
  },
  // v4 — Linear-anchored sharp radii (was: VCard/VDialog xl=24px, VChip lg=8px).
  // New: VCard/VDialog lg=8px, VChip sm=2px. Aligns with tokens.css --radius-md/--radius-xs.
  defaults: {
    VCard: { elevation: 0, rounded: "lg" },
    VBtn: { rounded: "lg", elevation: 0 },
    VTextField: { variant: "outlined", density: "comfortable", rounded: "lg" },
    VSelect: { variant: "outlined", density: "comfortable", rounded: "lg" },
    VAutocomplete: { variant: "outlined", density: "comfortable", rounded: "lg" },
    VTextarea: { variant: "outlined", density: "comfortable", rounded: "lg" },
    VDataTable: { hover: true },
    VChip: { rounded: "sm" },
    // Without a colour a slider takes surface-variant, which is near-white in this theme.
    VSlider: { color: "primary" },
    VAlert: { rounded: "lg", variant: "tonal" },
    VDialog: { rounded: "lg" },
    VMenu: { rounded: "lg" },
    // #77 — opaque high-contrast tooltip surface. The .fk-tooltip rule (tokens.css)
    // gives every v-tooltip a solid slate-900 surface so the busy page never bleeds
    // through the jargon explanation. Covers all v-tooltip users globally.
    VTooltip: { contentClass: "fk-tooltip" },
    VNavigationDrawer: { elevation: 0 },
    VAppBar: { elevation: 0 },
    VTabs: { rounded: "lg" },
    VTab: { rounded: "lg" },
  },
});
