import { describe, it, expect, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { retryWriteConflict } from "./retry-write-conflict.js";

const conflict = () =>
  new Prisma.PrismaClientKnownRequestError("write conflict", { code: "P2034", clientVersion: "test" });

describe("retryWriteConflict", () => {
  it("saves on a second try after another save got in first", async () => {
    const write = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValue("saved");
    await expect(retryWriteConflict(write)).resolves.toBe("saved");
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("gives up after three conflicts", async () => {
    const write = vi.fn().mockRejectedValue(conflict());
    await expect(retryWriteConflict(write)).rejects.toThrow("write conflict");
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("does not retry any other error", async () => {
    const write = vi.fn().mockRejectedValue(new Error("database down"));
    await expect(retryWriteConflict(write)).rejects.toThrow("database down");
    expect(write).toHaveBeenCalledTimes(1);
  });
});
