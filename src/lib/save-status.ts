import { ref } from "vue";

/**
 * Whether the signed-in user's changes have reached the server. "idle" means there is no server
 * (the demo keeps everything in the browser) or nothing has been changed yet.
 */
export type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

export const saveStatus = ref<SaveStatus>("idle");
