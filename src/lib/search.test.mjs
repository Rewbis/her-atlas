import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchCountries } from './search.ts';

const all = [['CIV', 'Côte d’Ivoire'], ['GIN', 'Guinea'], ['GNQ', 'Equatorial Guinea'], ['PNG', 'Papua New Guinea'], ['GBR', 'United Kingdom']]
  .map(([iso3, name]) => ({ iso3, name }));
const names = (q) => searchCountries(all, q).map((c) => c.iso3);

test('search ignores accents and punctuation, puts closest first, and accepts codes', () => {
  assert.deepEqual(names('cote d ivoire'), ['CIV']);
  assert.deepEqual(names('GUIN'), ['GIN', 'GNQ', 'PNG']);
  assert.deepEqual(names('gbr'), ['GBR']);
  assert.deepEqual(names('  '), []);
  assert.deepEqual(names('zzz'), []);
});
