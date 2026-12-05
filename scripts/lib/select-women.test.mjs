import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectWomen } from './select-women.mjs';

const mk = (id, sitelinks, occs, hasEn = true, birthYear = 1950) => ({ id, sitelinks, hasEn, occs, birthYear });

test('caps at target and never duplicates', () => {
  const pool = Array.from({ length: 100 }, (_, i) => mk(`Q${i}`, 100 - i, [`occ${i % 7}`]));
  const out = selectWomen([...pool, ...pool.slice(0, 10)], { target: 30 });
  assert.equal(out.length, 30);
  assert.equal(new Set(out.map((c) => c.id)).size, 30);
});

test('does not rank purely by sitelinks: lower-ranked occupations get in', () => {
  const actors = Array.from({ length: 40 }, (_, i) => mk(`A${i}`, 200 - i, ['actor']));
  const scientists = Array.from({ length: 5 }, (_, i) => mk(`S${i}`, 20 - i, ['scientist']));
  const out = selectWomen([...actors, ...scientists], { target: 30 });
  assert.equal(out.filter((c) => c.occs[0] === 'scientist').length, 5);
});

test('reserves a share for women without English Wikipedia when available', () => {
  const en = Array.from({ length: 60 }, (_, i) => mk(`E${i}`, 300 - i, [`o${i}`]));
  const nonEn = Array.from({ length: 20 }, (_, i) => mk(`N${i}`, 5, [`p${i}`], false));
  const out = selectWomen([...en, ...nonEn], { target: 30, nonEnShare: 1 / 3 });
  assert.ok(out.filter((c) => !c.hasEn).length >= 10);
});

test('quota shrinks gracefully when few non-English candidates exist', () => {
  const en = Array.from({ length: 50 }, (_, i) => mk(`E${i}`, 100 - i, [`o${i}`]));
  const out = selectWomen([...en, mk('N0', 1, ['x'], false)], { target: 30 });
  assert.equal(out.length, 30);
  assert.ok(out.some((c) => c.id === 'N0'));
});

test('returns everyone when the pool is smaller than target', () => {
  const out = selectWomen([mk('Q1', 3, []), mk('Q2', 2, [], false)], { target: 30 });
  assert.equal(out.length, 2);
});

test('is deterministic', () => {
  const pool = Array.from({ length: 80 }, (_, i) => mk(`Q${i}`, (i * 37) % 90, [`o${i % 5}`], i % 3 !== 0, 1800 + i));
  assert.deepEqual(selectWomen(pool).map((c) => c.id), selectWomen([...pool].reverse()).map((c) => c.id));
});
