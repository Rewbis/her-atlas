import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCorrections, mergeWomen, publishedTestimonies } from './publications.ts';

const middle = (iso3) => (iso3 === 'KEN' ? { lat: 1, lng: 2 } : null);
const woman = (over = {}) => ({
  wikidata_qid: null, name: 'New', born: null, died: null, place: null, lat: null, lng: null,
  occupations: [], description: null, source_urls: ['https://a.test'], ...over,
});
const pub = (kind, iso3, content, id = 'p1') => ({ id, submission_id: 's', kind, iso3, content, published_at: '' });
const base = [{ id: 'Q1', name: 'Old', born: 1900, died: null, countries: ['GBR', 'IRL'], lat: 50, lng: 0, approxLocation: false, occupations: ['poet'], wikipedia: [{ lang: 'en' }], description: 'd', place: 'X' }];

test('a contribution about a woman already shown replaces what it fills in and keeps the rest', () => {
  const out = mergeWomen(base, [pub('notable_woman', 'GBR', woman({ wikidata_qid: 'Q1', name: 'Fixed', born: 1901 }))], middle);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].name, out[0].born, out[0].occupations, out[0].countries, out[0].lat, out[0].curated],
    ['Fixed', 1901, ['poet'], ['GBR', 'IRL'], 50, true]);
});

test('a new woman without coordinates goes to the middle of her country, marked approximate', () => {
  const out = mergeWomen(base, [pub('notable_woman', 'KEN', woman()), pub('notable_woman', 'XXX', woman(), 'p2')], middle);
  assert.equal(out.length, 2, 'a country not on the globe adds no broken point');
  assert.deepEqual([out[1].lat, out[1].lng, out[1].approxLocation], [1, 2, true]);
});

test('figure corrections: latest wins, outdated ones are ignored, other layers untouched', () => {
  const layer = { id: 'x', values: { KEN: { value: 5, year: 2020 } }, coverage: { countries: 1, onGlobe: 1, minYear: 2020, maxYear: 2020 } };
  const fix = (value, year, iso3 = 'KEN', id = 'x') => pub('indicator_correction', iso3, { indicator_id: id, value, year, source_url: 'https://a.test', note: null });
  assert.equal(applyCorrections(layer, [fix(9, 2019), fix(9, 2021, 'KEN', 'other')]), layer);
  const out = applyCorrections(layer, [fix(6, 2021), fix(0, 2021), fix(7, 2022, 'GBR')]);
  assert.deepEqual([out.values.KEN.value, out.values.KEN.corrected, out.coverage.countries, out.coverage.maxYear], [0, true, 2, 2022]);
  assert.equal(layer.values.KEN.value, 5);
});

test('a testimony with no attribution reads Anonymous', () => {
  const [t] = publishedTestimonies([pub('testimony', 'KEN', { title: 'T', transcript: 'b', language: 'sw', translation_en: null, translated_by: null, attribution: null, content_warnings: ['medical'], media: [{ id: '1', kind: 'audio', alt: null, url: 'https://a.test/x' }, { id: '2', kind: 'image', alt: 'y', url: null }] })]);
  assert.deepEqual([t.attribution, t.contentNotes, t.placeholder, t.media.map((m) => m.id)], ['Anonymous', ['Medical'], false, ['1']]);
});
