// Export every table of the public schema to one gzipped JSON-lines file, in one snapshot.
// Usage: node export-tables.cjs <app server folder> <output file>
// Uses the live app's own Prisma client and env file, so nothing extra is installed.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { createRequire } = require("node:module");

async function main() {
  const [serverDir, outFile] = process.argv.slice(2);
  const fromApp = createRequire(path.join(serverDir, "package.json"));
  fromApp("dotenv").config({ path: path.join(serverDir, ".env") });
  const { PrismaClient, Prisma } = fromApp("@prisma/client");

  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("connection_limit", "1");
  const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });

  try {
    const lines = [];
    const counts = await prisma.$transaction(
      async (tx) => {
        const tables = await tx.$queryRaw`
          SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
        if (tables.length === 0) throw new Error("no tables found");
        const result = [];
        for (const { name } of tables) {
          const quoted = `"public"."${name.replaceAll('"', '""')}"`;
          const rows = await tx.$queryRawUnsafe(`SELECT to_jsonb(t)::text AS row FROM ${quoted} t`);
          lines.push(JSON.stringify({ table: name, rows: rows.length }));
          for (const { row } of rows) lines.push(row);
          result.push(rows.length);
        }
        return result;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 120000 },
    );
    fs.writeFileSync(outFile, zlib.gzipSync(`${lines.join("\n")}\n`), { mode: 0o600, flag: "wx" });
    console.log(`exported ${counts.length} tables, ${counts.reduce((a, b) => a + b, 0)} rows`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
