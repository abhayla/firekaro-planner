// Put the data of a `gh-db-*.jsonl.gz` export (export-tables.cjs) back into the database.
//
//   node restore-tables.cjs <app server folder> <export file>             rehearsal: changes nothing
//   node restore-tables.cjs <app server folder> <export file> --replace   replaces the data
//
// Everything happens in one transaction: it all goes in, or nothing changes. The database
// structure is not touched (columns added since the export get their default), and neither is
// Prisma's migration history. Before replacing, the current data is exported beside the file.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");

const HISTORY = "_prisma_migrations";
const REHEARSAL = Symbol("rehearsal");
const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const table = (name) => `"public".${quote(name)}`;

function readExport(file) {
  const lines = zlib.gunzipSync(fs.readFileSync(file)).toString("utf8").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const tables = new Map();
  for (let i = 0; i < lines.length; ) {
    const header = JSON.parse(lines[i]);
    const rows = lines.slice(i + 1, i + 1 + header.rows);
    if (typeof header.table !== "string" || rows.length !== header.rows) {
      throw new Error("the export file is not complete");
    }
    tables.set(header.table, rows);
    i += 1 + header.rows;
  }
  tables.delete(HISTORY);
  if (tables.size === 0) throw new Error("the export file holds no tables");
  return tables;
}

// Parents before children, so every reference exists when its row arrives.
function inOrder(names, links) {
  const done = [];
  const left = new Set(names);
  while (left.size > 0) {
    const ready = [...left].filter((name) =>
      links.every((l) => l.child !== name || l.parent === name || !left.has(l.parent)),
    );
    if (ready.length === 0) throw new Error("tables refer to each other in a circle");
    for (const name of ready) {
      done.push(name);
      left.delete(name);
    }
  }
  return done;
}

async function restore(tx, backup, replace) {
  const present = (
    await tx.$queryRaw`SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'`
  ).map((t) => t.name);
  const links = await tx.$queryRaw`
    SELECT c.relname::text AS child, p.relname::text AS parent
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'public'`;

  for (const [name, rows] of backup) {
    if (present.includes(name)) continue;
    if (rows.length > 0) throw new Error(`table ${name} holds data in the export but no longer exists`);
    backup.delete(name);
  }

  // A newer table that points at a restored one must be emptied with it; only if it is empty.
  const emptied = new Set(backup.keys());
  for (let grew = true; grew; ) {
    grew = false;
    for (const { child, parent } of links) {
      if (!emptied.has(parent) || emptied.has(child)) continue;
      const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${table(child)}`);
      if (n > 0) throw new Error(`table ${child} is newer than the export and holds data`);
      emptied.add(child);
      grew = true;
    }
  }
  await tx.$executeRawUnsafe(`TRUNCATE ${[...emptied].map(table).join(", ")}`);

  const report = [];
  for (const name of inOrder([...backup.keys()], links)) {
    const rows = backup.get(name);
    if (rows.length > 0) {
      const columns = (
        await tx.$queryRaw`
          SELECT column_name::text AS name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ${name} AND is_generated = 'NEVER'`
      ).map((c) => c.name);
      const saved = Object.keys(JSON.parse(rows[0]));
      const lost = saved.filter((c) => !columns.includes(c));
      if (lost.length > 0) {
        throw new Error(`table ${name} no longer has the column ${lost.join(", ")}`);
      }
      const list = saved.map(quote).join(", ");
      // The row text is passed through untouched, so large and decimal numbers stay exact.
      await tx.$executeRawUnsafe(
        `INSERT INTO ${table(name)} (${list})
         SELECT ${list} FROM jsonb_populate_recordset(NULL::${table(name)}, $1::text::jsonb)`,
        `[${rows.join(",")}]`,
      );
      for (const column of saved) {
        const [{ seq }] = await tx.$queryRawUnsafe(
          "SELECT pg_get_serial_sequence($1, $2) AS seq",
          table(name),
          column,
        );
        if (seq) {
          await tx.$queryRawUnsafe(
            `SELECT setval($1::text::regclass, coalesce(max(${quote(column)}), 1),
                    max(${quote(column)}) IS NOT NULL)::text FROM ${table(name)}`,
            seq,
          );
        }
      }
    }
    const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${table(name)}`);
    if (n !== rows.length) throw new Error(`table ${name}: ${n} rows went in, ${rows.length} expected`);
    report.push(`${name}: ${n}`);
  }

  report.sort();
  if (!replace) throw Object.assign(new Error("rehearsal"), { [REHEARSAL]: report });
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const replace = args[2] === "--replace";
  const [serverDir, file] = args;
  if (!serverDir || !file || args.length > (replace ? 3 : 2)) {
    throw new Error("usage: node restore-tables.cjs <app server folder> <export file> [--replace]");
  }
  const backup = readExport(file);
  const fromApp = createRequire(path.resolve(serverDir, "package.json"));
  fromApp("dotenv").config({ path: path.resolve(serverDir, ".env") });
  const { PrismaClient } = fromApp("@prisma/client");

  if (replace) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const safety = path.join(path.dirname(path.resolve(file)), `before-restore-${stamp}.jsonl.gz`);
    const exporter =
      process.env.FIREKARO_EXPORTER || "/usr/local/lib/firekaro-release/export-tables.cjs";
    execFileSync(process.execPath, [exporter, path.resolve(serverDir), safety], { stdio: "inherit" });
    console.log(`today's data saved first, in ${safety}`);
  }

  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("connection_limit", "1");
  const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const report = await prisma.$transaction((tx) => restore(tx, backup, replace), {
      timeout: 600000,
    });
    console.log(report.join("\n"));
    console.log(`RESTORED ${report.length} tables.`);
  } catch (error) {
    if (!error[REHEARSAL]) throw error;
    console.log(error[REHEARSAL].join("\n"));
    console.log(`REHEARSAL OK: ${error[REHEARSAL].length} tables would be restored. Nothing was changed.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`NOT RESTORED, nothing was changed: ${error.message}`);
  process.exit(1);
});
