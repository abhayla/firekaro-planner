import { describe, it, expect } from "vitest";
import { docRevision, saveIfCurrent } from "./doc-revision";

function store(initial: unknown) {
  let doc = initial;
  const save = (expected: string | undefined, incoming: unknown) =>
    saveIfCurrent({
      key: "u:doc",
      expected,
      incoming,
      read: async () => doc,
      write: async () => {
        doc = incoming;
      },
    });
  return { save, current: () => doc };
}

describe("doc revision", () => {
  it("ignores key order and missing-versus-undefined", () => {
    expect(docRevision({ a: 1, b: { c: 2, d: undefined } })).toBe(docRevision({ b: { c: 2 }, a: 1 }));
    expect(docRevision(null)).toBe("none");
  });

  it("refuses an out-of-date copy and leaves the newer one in place", async () => {
    const s = store({ inflation: 6 });
    const loaded = docRevision(s.current());
    expect(await s.save(loaded, { inflation: 8 })).not.toBeNull();
    expect(await s.save(loaded, { inflation: 6, equity: 10 })).toBeNull();
    expect(s.current()).toEqual({ inflation: 8 });
  });

  it("accepts a retry of a save that was stored", async () => {
    const s = store(null);
    const first = await s.save("none", [1]);
    expect(await s.save("none", [1])).toBe(first);
  });

  it("lets only one of two saves made at the same moment through", async () => {
    const s = store({ v: 0 });
    const loaded = docRevision(s.current());
    const results = await Promise.all([s.save(loaded, { v: 1 }), s.save(loaded, { v: 2 })]);
    expect(results.filter((r) => r === null)).toHaveLength(1);
  });
});
