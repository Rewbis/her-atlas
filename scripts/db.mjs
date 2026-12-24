// Shared connection to the hosted Supabase database (SUPABASE_DB_URL in .env).
import { readFileSync } from 'node:fs';
import pg from 'pg';

// Supabase signs database certificates with its own root, so Node does not
// trust them by default. Verify against that root (a public certificate,
// recorded from the project's server on 2026-12-24) rather than skip the check.
const ca = readFileSync(new URL('../supabase/root-ca.crt', import.meta.url), 'utf8');

export async function connect() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error('SUPABASE_DB_URL is not set (see .env.example)');
  const client = new pg.Client({
    connectionString: url,
    ssl: { ca, rejectUnauthorized: true },
    connectionTimeoutMillis: 15_000,
  });
  await client.connect();
  return client;
}

/** Versions already recorded in the Supabase CLI's migration history table. */
export async function appliedVersions(client) {
  const { rows } = await client.query(`select to_regclass('supabase_migrations.schema_migrations') as t`);
  if (!rows[0].t) return new Set();
  const r = await client.query('select version from supabase_migrations.schema_migrations');
  return new Set(r.rows.map((x) => x.version));
}
