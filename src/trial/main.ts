import "@fontsource/plus-jakarta-sans/latin-400.css";
import "@fontsource/plus-jakarta-sans/latin-500.css";
import "@fontsource/plus-jakarta-sans/latin-700.css";
import "@fontsource/outfit/latin-700.css";
import "./trial.css";
import { createApp } from "vue";
import { createPinia } from "pinia";
import { setAuthProvider } from "@/lib/auth-provider";
import TrialApp from "./TrialApp.vue";

// Its own storage namespace: the trial can never read or overwrite a plan made in the real app.
setAuthProvider({ getCurrentUserId: () => "trial-look", isAuthenticated: () => false });

createApp(TrialApp).use(createPinia()).mount("#trial");
