import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLeaveOut, parseLeaveOut } from './leave-out.mjs';

test('reads a list separated by commas, spaces or lines, and refuses typos without repeating them', () => {
  assert.deepEqual([...parseLeaveOut(' Q1, q22\nQ333 ')], ['Q1', 'Q22', 'Q333']);
  assert.equal(parseLeaveOut(undefined).size, 0);
  assert.throws(() => parseLeaveOut('Q1, Jane Doe'), (e) => /not Wikidata IDs/.test(e.message) && !/Jane/.test(e.message));
});

test('removes a woman everywhere and corrects the totals, leaving the original alone', () => {
  const file = {
    perCountry: { AAA: { selected: 2, withoutEnglishWikipedia: 1 }, BBB: { selected: 1, withoutEnglishWikipedia: 1 } },
    women: [{ id: 'Q1', countries: ['AAA', 'BBB'], hasEnglishWikipedia: false }, { id: 'Q2', countries: ['AAA'], hasEnglishWikipedia: true }],
  };
  const out = applyLeaveOut(file, new Set(['Q1', 'Q9']));
  assert.deepEqual(out.women.map((w) => w.id), ['Q2']);
  assert.deepEqual(out.perCountry, { AAA: { selected: 1, withoutEnglishWikipedia: 0 }, BBB: { selected: 0, withoutEnglishWikipedia: 0 } });
  assert.equal(file.women.length, 2);
  assert.equal(file.perCountry.AAA.selected, 2);
  assert.equal(applyLeaveOut(file, new Set()), file);
});
