// Compare a submission with what the public sees now, field by field.
import type { NotableWoman } from '../lib/data';

export type Content = Record<string, unknown>;
export interface Difference { label: string; before: string; after: string; changed: boolean }

const LABELS: Record<string, string> = {
  title: 'Title', transcript: 'Transcript', language: 'Language', translation_en: 'English translation',
  translated_by: 'Translated by', anonymity: 'Anonymity', attribution: 'Name shown', content_warnings: 'Content warnings',
  audio_only: 'Audio only', media: 'Recordings and pictures', name: 'Name', born: 'Born', died: 'Died', place: 'Birthplace', lat: 'Latitude', lng: 'Longitude',
  occupations: 'Occupations', description: 'Description', wikidata_qid: 'Wikidata ID', source_urls: 'Sources',
  value: 'Value', year: 'Year', source_url: 'Source', note: 'Note',
};

// Part of the id shows when one file has replaced another of the same kind.
const showMedia = (m: { id: string; kind: string; alt: string | null }) => `${m.kind} ${m.id.slice(0, 4)}${m.alt ? ` (${m.alt})` : ''}`;
const show = (v: unknown): string =>
  Array.isArray(v) && typeof v[0] === 'object' ? v.map(showMedia).join(', ') : v == null || v === '' || (Array.isArray(v) && !v.length) ? '' : Array.isArray(v) ? v.join(', ') : v === true ? 'Yes' : v === false ? 'No' : String(v);

/**
 * One row per field that has a value on either side. With keepsMissing, a field
 * the submission leaves empty keeps its current value (see toWoman), so it is
 * not reported as removed.
 */
export function compare(before: Content, after: Content, keepsMissing = false): Difference[] {
  return Object.entries(LABELS).flatMap(([key, label]) => {
    const b = show(before[key]);
    const a = show(after[key]) || (keepsMissing ? b : '');
    return b || a ? [{ label, before: b, after: a, changed: a !== b }] : [];
  });
}

export const womanContent = (w: NotableWoman): Content => ({
  name: w.name, born: w.born, died: w.died, place: w.place, lat: w.lat, lng: w.lng,
  occupations: w.occupations, description: w.description, wikidata_qid: w.id, source_urls: w.sourceUrls ?? [],
});
