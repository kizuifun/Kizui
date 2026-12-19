// Applies migrations/*.sql in order, each in its own transaction.
// Reads DATABASE_URL from the environment. Run with: npm run migrate
import { readdir, readFile } from "node:fs/promises";
// Declared by apps/web; npm workspaces hoists it to the root node_modules.
import postgres from "postgres";

const DIR = new URL("../migrations/", import.meta.url);
const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
// Any fixed number; it only has to be the same for every run of this script.
const LOCK_ID = 4663;

async function migrationFiles() {
  const names = (await readdir(DIR)).filter((n) => n.endsWith(".sql")).sort();
  const bad = names.filter((n) => !FILE_NAME.test(n));
  if (bad.length > 0) throw new Error(`badly named migration: ${bad.join(", ")} (expected 0001_name.sql)`);
  const numbers = names.map((n) => n.slice(0, 4));
  const repeated = numbers.find((n, i) => numbers.indexOf(n) !== i);
  if (repeated) throw new Error(`two migrations are numbered ${repeated}`);
  return names;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const names = await migrationFiles();

  const sql = postgres(url, { max: 1, fetch_types: false, onnotice: () => {} });
  try {
    // The lock is per transaction, so it also works through a transaction pooler.
    const lock = (tx) => tx`SELECT pg_advisory_xact_lock(${LOCK_ID}::bigint)`;

    await sql.begin(async (tx) => {
      await lock(tx);
      await tx`
        CREATE TABLE IF NOT EXISTS _migrations (
          name        TEXT PRIMARY KEY,
          applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
    });

    let applied = 0;
    for (const name of names) {
      const text = await readFile(new URL(name, DIR), "utf8");
      try {
        const ran = await sql.begin(async (tx) => {
          await lock(tx);
          const done = await tx`SELECT 1 FROM _migrations WHERE name = ${name}`;
          if (done.length > 0) return false;
          await tx.unsafe(text).simple();
          await tx`INSERT INTO _migrations (name) VALUES (${name})`;
          return true;
        });
        if (ran) {
          applied++;
          console.log(`applied ${name}`);
        }
      } catch (err) {
        throw new Error(`${name} failed and was rolled back: ${err.message}`, { cause: err });
      }
    }
    console.log(applied === 0 ? `up to date (${names.length} migrations)` : `done, ${applied} applied`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  // The message only: a connection error must not print the connection string.
  console.error(`migrate: ${err.message || err.code || "failed"}`);
  process.exitCode = 1;
});
