// Test harness: a throwaway Postgres (PGlite, in-process WASM) with a minimal
// stand-in for Supabase's auth/storage schemas, then every migration in order.
// Queries can run as the anon role, as a signed-in user, or as the service role,
// the same way Supabase's API sets the role and JWT claims per request.

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const migrationsDir = new URL('../migrations/', import.meta.url);

export function migrationFiles() {
  return readdirSync(migrationsDir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
}

export async function freshDb() {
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

  /** Simulate Supabase Auth creating an account (fires the new-user trigger). */
  async createUser(email) {
    const [{ id }] = await this.owner('insert into auth.users (email) values ($1) returning id', [email]);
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
