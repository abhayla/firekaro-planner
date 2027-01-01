import { describe, it, expect, afterEach } from "vitest";
import { installSharedPreview, isSharedPreview, MemoryAdapter } from "./shared-preview";
import { getAdapter, setAdapter } from "./storage-adapter";
import { buildShareUrl } from "./quick-share";
import { emptyQuickAnswers } from "@/types/quick-number";

const url = new URL(buildShareUrl({ ...emptyQuickAnswers(), spend: 50000 }, "https://example.test"));
const shared = { pathname: url.pathname, search: url.search };

describe("shared result preview", () => {
  afterEach(() => setAdapter(null));

  it("puts a shared link on an in-memory store", () => {
    expect(installSharedPreview(shared, null)).toBe(true);
    expect(isSharedPreview()).toBe(true);
    expect(getAdapter()).toBeInstanceOf(MemoryAdapter);
  });

  it("leaves the visitor's own store for a plain visit, a broken link or another page", () => {
    for (const location of [
      { pathname: "/quick", search: "" },
      { pathname: "/quick", search: "?r=nonsense" },
      { pathname: "/", search: url.search },
    ]) {
      expect(installSharedPreview(location, null), location.pathname + location.search).toBe(false);
      expect(getAdapter()).toBeNull();
    }
  });

  it("opens the visitor's own store once they have chosen to use the answers", () => {
    expect(installSharedPreview(shared, { useSharedAnswers: "{}" })).toBe(false);
    expect(getAdapter()).toBeNull();
  });
});
