// Test harness: a throwaway Postgres (PGlite, in-process WASM) with a minimal
// stand-in for Supabase's auth/storage schemas, then every migration in order.
// Queries can run as the anon role, as a signed-in user, or as the service role,
// the same way Supabase's API sets the role and JWT claims per request.
//
// With TEST_HOSTED=1 the same tests run against the real Supabase database in
// SUPABASE_DB_URL instead (npm run test:db:hosted). Everything, including any
// migration not yet applied there, happens in one transaction that is always
// rolled back, so no test data is ever kept.

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const migrationsDir = new URL('../migrations/', import.meta.url);

export function migrationFiles() {
  return readdirSync(migrationsDir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
}

export async function freshDb() {
  if (process.env.TEST_HOSTED) return hostedDb();
  const pg = await PGlite.create();
  await pg.exec(readFileSync(new URL('./supabase-shim.sql', import.meta.url), 'utf8'));
  for (const f of migrationFiles()) {
    try {
      await pg.exec(readFileSync(new URL(f, migrationsDir), 'utf8'));
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${e.message}`);
    }
  }
  return new TestDb(pg);
}

async function hostedDb() {
  const { connect, appliedVersions } = await import('../../scripts/db.mjs');
  const client = await connect();
  const applied = await appliedVersions(client);
  await client.query('begin');
  try {
    for (const f of migrationFiles()) {
      if (!applied.has(f.split('_')[0])) {
        await client.query(readFileSync(new URL(f, migrationsDir), 'utf8')).catch((e) => {
          throw new Error(`Migration ${f} failed: ${e.message}`);
        });
      }
    }
  } catch (e) {
    await client.end(); // closing the connection rolls back
    throw e;
  }
  return new HostedTestDb(client);
}

export const ANON = Symbol('anon');
export const SERVICE = Symbol('service_role');

class TestDb {
  constructor(pg) {
    this.pg = pg;
  }

  /** Run as the database owner (like a migration or the SQL editor). */
  async owner(sql, params = []) {
    return (await this.pg.query(sql, params)).rows;
  }

  async close() {
    await this.pg.close();
  }

  /** Simulate Supabase Auth creating an account (fires the new-user trigger). */
  async createUser(email) {
    const [{ id }] = await this.owner('insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id', [email]);
    return id;
  }

  /** Run one statement as ANON, SERVICE, or a user id (role "authenticated"). */
  async as(who, sql, params = []) {
    return this.pg.transaction(async (tx) => {
      if (who === ANON) {
        await tx.query('set local role anon');
      } else if (who === SERVICE) {
        await tx.query('set local role service_role');
        await tx.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
      } else {
        await tx.query('set local role authenticated');
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub: who, role: 'authenticated' }),
        ]);
      }
      return (await tx.query(sql, params)).rows;
    });
  }
}

/** Same interface on a real connection: one outer transaction, a savepoint per call. */
class HostedTestDb extends TestDb {
  constructor(client) {
    super({
      query: (sql, params) => this.savepoint((tx) => tx.query(sql, params)),
      transaction: (fn) => this.savepoint(fn),
    });
    this.client = client;
  }

  async savepoint(fn) {
    await this.client.query('savepoint t');
    try {
      const result = await fn(this.client);
      // SET LOCAL lasts until the outer transaction ends, so undo it by hand.
      await this.client.query('reset role');
      await this.client.query(`select set_config('request.jwt.claims', '', true)`);
      await this.client.query('release savepoint t');
      return result;
    } catch (e) {
      await this.client.query('rollback to savepoint t');
      throw e;
    }
  }

  async close() {
    await this.client.query('rollback');
    await this.client.end();
  }
}

/** Assert that a query fails with the given SQLSTATE (and optionally a message pattern). */
export async function rejects(promise, code, pattern) {
  try {
    await promise;
  } catch (e) {
    assert.equal(e.code, code, `expected SQLSTATE ${code}, got ${e.code}: ${e.message}`);
    if (pattern) assert.match(e.message, pattern);
    return e;
  }
  assert.fail(`expected an error with SQLSTATE ${code}, but the query succeeded`);
}

export const PERMISSION_DENIED = '42501'; // no grant, or blocked by an RLS WITH CHECK
export const CHECK_FAILED = '23514';
export const INVALID_STATE = '22023';
export const NOT_FOUND = 'P0002';
