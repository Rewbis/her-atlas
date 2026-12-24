// Runs the RLS tests against the hosted database (rolled back at the end).
import { spawnSync } from 'node:child_process';

const r = spawnSync(
  process.execPath,
  ['--env-file=.env', '--test', '--test-concurrency=1', 'supabase/tests/rls.test.mjs'],
  { stdio: 'inherit', env: { ...process.env, TEST_HOSTED: '1' } },
);
process.exit(r.status ?? 1);
