import { Prisma } from "@prisma/client";

/** P2034: a serializable transaction lost to another one. P2002: two first saves both tried to create the row. */
const CONFLICT_CODES = new Set(["P2034", "P2002"]);
const ATTEMPTS = 3;

export function isWriteConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && CONFLICT_CODES.has(err.code);
}

/** Runs a whole read-modify-write again when another save of the same row got in first. */
export async function retryWriteConflict<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write();
    } catch (err) {
      if (attempt >= ATTEMPTS || !isWriteConflict(err)) throw err;
    }
  }
}
