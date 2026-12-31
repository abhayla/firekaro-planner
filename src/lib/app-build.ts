/**
 * Which release of the app is running. A release can change the calculation, and a date that moved
 * for that reason is not the user's progress, so saved states remember the release that made them.
 */
declare const __APP_BUILD__: string;
export const APP_BUILD: string = typeof __APP_BUILD__ === "string" ? __APP_BUILD__ : "unbuilt";
