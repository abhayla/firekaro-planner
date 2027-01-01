import { vi } from "vitest";

/**
 * Every unit test runs on this date. Sample households and many assertions count ages and years
 * from "today", so on a moving clock the suite changes its answers at a new year or a birthday.
 * A test about the calendar sets its own time with `vi.setSystemTime`.
 */
export const TEST_NOW = new Date("2026-12-30T06:00:00Z");

vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(TEST_NOW);
