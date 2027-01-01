import { ref } from "vue";

/**
 * Whether the signed-in user's changes have reached the server. "idle" means there is no server
 * (the demo keeps everything in the browser) or nothing has been changed yet. "not-loaded": the
 * server could not be read at start, so nothing typed on this visit reaches it.
 */
export type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict" | "not-loaded";

export const saveStatus = ref<SaveStatus>("idle");
