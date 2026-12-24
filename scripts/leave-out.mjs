// Removes the women in EXCLUDED_WOMEN from the published file now, without
// waiting for the weekly rebuild. Run with: npm run data:leave-out
import { readFile, writeFile } from 'node:fs/promises';
import { applyLeaveOut, parseLeaveOut } from './lib/leave-out.mjs';

const path = new URL('../public/data/notable-women.json', import.meta.url);
const leaveOut = parseLeaveOut(process.env.EXCLUDED_WOMEN);
const file = JSON.parse(await readFile(path, 'utf8'));
const out = applyLeaveOut(file, leaveOut);
if (out !== file) await writeFile(path, JSON.stringify(out));
console.log(`${leaveOut.size} on the leave-out list; ${file.women.length - out.women.length} removed from the site's file.`);
