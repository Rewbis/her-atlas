// Sets up the hourly job on the hosted project that deletes public copies of
// recordings and pictures once consent has ended or a withdrawal's own clean-up
// failed. It holds no key: see supabase/functions/media. Safe to run again.
import { connect } from './db.mjs';

const url = process.env.VITE_SUPABASE_URL;
if (!url?.startsWith('https://')) throw new Error('Set VITE_SUPABASE_URL in .env');
const pg = await connect();
await pg.query('create extension if not exists pg_cron');
await pg.query('create extension if not exists pg_net');
await pg.query(`select cron.schedule('her-atlas-media-cleanup', '7 * * * *', $1)`, [
  `select net.http_post(url := '${new URL('/functions/v1/media', url)}', body := '{"action":"cleanup"}'::jsonb, timeout_milliseconds := 30000)`,
]);
console.log((await pg.query(`select jobname, schedule, active from cron.job where jobname = 'her-atlas-media-cleanup'`)).rows);
await pg.end();
