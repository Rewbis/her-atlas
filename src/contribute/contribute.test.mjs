import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoLink } from '../lib/videoLink.ts';
import { blankForm, consentRow, detailsRow, targetRef } from './formModel.ts';

test('video links: YouTube and Vimeo only, unlisted Vimeo code kept', () => {
  const yt = { provider: 'youtube', ref: 'dQw4w9WgXcQ' };
  assert.deepEqual(parseVideoLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), yt);
  assert.deepEqual(parseVideoLink(' https://youtu.be/dQw4w9WgXcQ '), yt);
  assert.deepEqual(parseVideoLink('https://vimeo.com/123/abc9'), { provider: 'vimeo', ref: '123/abc9' });
  assert.deepEqual(parseVideoLink('https://player.vimeo.com/video/123?h=abc9'), { provider: 'vimeo', ref: '123/abc9' });
  for (const bad of ['', 'youtube', 'http://youtu.be/dQw4w9WgXcQ', 'https://evil.test/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ', 'https://vimeo.com/channels']) {
    assert.equal(parseVideoLink(bad), null, bad);
  }
});

test('an anonymous testimony never sends a name left in the form', () => {
  const f = { ...blankForm, title: 'T', language: 'en', publicName: 'Real Name' };
  assert.equal(detailsRow('testimony', f).public_name, null);
  assert.throws(() => detailsRow('testimony', { ...f, anonymity: 'named', publicName: ' ' }), /name to show/);
});

test('forms explain what is missing or wrong', () => {
  assert.throws(() => detailsRow('notable_woman', { ...blankForm, name: 'A', lat: '5' }), /both latitude/);
  assert.throws(() => detailsRow('notable_woman', { ...blankForm, name: 'A', sources: 'example.org' }), /full web address/);
  assert.throws(() => detailsRow('indicator_correction', { ...blankForm, indicatorId: 'x', year: '2020', sourceUrl: 'https://a.test' }), /correct value/);
  assert.equal(detailsRow('indicator_correction', { ...blankForm, indicatorId: 'x', value: '0', year: '2020', sourceUrl: 'https://a.test' }).value, 0);
  assert.equal(consentRow(blankForm, false), null);
  assert.throws(() => consentRow({ ...blankForm, scopeWhere: 'Here' }, false), /partly/);
  assert.equal(targetRef('indicator_correction', { ...blankForm, indicatorId: 'x', iso3: 'GBR' }), 'indicator:x:GBR');
});

test('linked videos use the no-cookie players and keep the unlisted code', async () => {
  const { embedUrl } = await import('../lib/videoLink.ts');
  assert.equal(embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(embedUrl('https://vimeo.com/123456/abc123'), 'https://player.vimeo.com/video/123456?dnt=1&h=abc123');
  assert.equal(embedUrl('https://evil.test/embed/x'), null);
});

test('comparison shows only real changes, and empty fields keep their value for a known woman', async () => {
  const { compare } = await import('./compare.ts');
  const before = { name: 'A', born: 1900, occupations: ['poet'], place: 'X' };
  const after = { name: 'A', born: 1901, occupations: ['poet'], place: null, note: '' };
  const changed = (keep) => compare(before, after, keep).filter((r) => r.changed).map((r) => [r.label, r.before, r.after]);
  assert.deepEqual(changed(true), [['Born', '1900', '1901']]);
  assert.deepEqual(changed(false), [['Born', '1900', '1901'], ['Birthplace', 'X', '']]);
  assert.deepEqual(compare({ value: 0 }, { value: 0 }).map((r) => r.after), ['0']);
});
