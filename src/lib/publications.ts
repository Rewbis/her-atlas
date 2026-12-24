// Published contributions, read live from the database, and how they combine
// with the static data. The database decides what is public; see
// supabase/migrations/20261206000300_publications.sql.
import type { IndicatorLayer, NotableWoman, Testimony, TestimonyMedia } from './data';
import { CONTENT_WARNINGS } from './contentWarnings.ts';

export interface TestimonyContent {
  title: string;
  transcript: string;
  language: string;
  translation_en: string | null;
  translated_by: string | null;
  attribution: string | null;
  content_warnings: string[];
  /** In a preview, an upload that isn't public yet has no url. */
  media: (Omit<TestimonyMedia, 'url'> & { url: string | null })[];
}
export interface WomanContent {
  wikidata_qid: string | null;
  name: string;
  born: number | null;
  died: number | null;
  place: string | null;
  lat: number | null;
  lng: number | null;
  occupations: string[];
  description: string | null;
  source_urls: string[];
}
export interface IndicatorContent {
  indicator_id: string;
  value: number;
  year: number;
  source_url: string;
  note: string | null;
}

interface Base { id: string; submission_id: string; iso3: string; published_at: string }
export type Publication = Base & (
  | { kind: 'testimony'; content: TestimonyContent }
  | { kind: 'notable_woman'; content: WomanContent }
  | { kind: 'indicator_correction'; content: IndicatorContent }
);

const PAGE = 1000;

/** Every public row of a table. Empty if the site has no database settings. */
async function loadAll<T>(table: string, query: string, what: string): Promise<T[]> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) return [];
  const all: T[] = [];
  for (;;) {
    const page = `limit=${PAGE}&offset=${all.length}`;
    const res = await fetch(`${url}/rest/v1/${table}?${query}&${page}`, { headers: { apikey: key } }).catch(() => null);
    if (!res?.ok) throw new Error(`Could not load ${what}`);
    const rows = (await res.json()) as T[];
    all.push(...rows);
    if (rows.length < PAGE) return all;
  }
}

/** Everything currently public, oldest first. */
export const loadPublications = () =>
  loadAll<Publication>('publications', 'select=id,submission_id,kind,iso3,content,published_at&order=published_at,id', 'contributions');

export interface SupportService {
  id: string;
  iso3: string;
  name: string;
  description: string | null;
  url: string | null;
  phone: string | null;
  languages: string[];
  last_checked: string | null;
}

/** Support services added by approvers. */
export const loadSupportServices = () =>
  loadAll<SupportService>('support_services', 'select=id,iso3,name,description,url,phone,languages,last_checked&order=iso3,sort_order,name,id', 'support services');

export function toTestimony(p: Pick<Base, 'id' | 'iso3'>, c: TestimonyContent): Testimony {
  return {
    id: p.id, iso3: p.iso3, title: c.title, body: c.transcript, language: c.language,
    translationEn: c.translation_en, translatedBy: c.translated_by,
    attribution: c.attribution ?? 'Anonymous',
    contentNotes: c.content_warnings.map((w) => CONTENT_WARNINGS[w] ?? w),
    media: c.media.flatMap((m) => (m.url ? [{ ...m, url: m.url }] : [])),
    placeholder: false,
  };
}

export const publishedTestimonies = (pubs: Publication[]): Testimony[] =>
  pubs.flatMap((p) => (p.kind === 'testimony' ? [toTestimony(p, p.content)] : [])).reverse();

/** Where to put a woman with no coordinates: the middle of her country, or null if it isn't on the globe. */
export type Locate = (iso3: string) => { lat: number; lng: number } | null;

/**
 * A woman as shown on the globe. If she is already there (same Wikidata ID),
 * the contribution replaces what it fills in and keeps the rest.
 */
export function toWoman(p: Pick<Base, 'id' | 'iso3'>, c: WomanContent, existing: NotableWoman | undefined, locate: Locate): NotableWoman | null {
  const own = c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null;
  const point = own ?? (existing ? { lat: existing.lat, lng: existing.lng } : locate(p.iso3));
  if (!point) return null;
  return {
    id: c.wikidata_qid ?? `contribution-${p.id}`,
    name: c.name,
    nameLang: null,
    description: c.description ?? existing?.description ?? null,
    born: c.born ?? existing?.born ?? null,
    died: c.died ?? existing?.died ?? null,
    countries: existing?.countries.includes(p.iso3) ? existing.countries : [p.iso3],
    place: c.place ?? existing?.place ?? null,
    ...point,
    approxLocation: own ? false : existing?.approxLocation ?? true,
    occupations: c.occupations.length ? c.occupations : existing?.occupations ?? [],
    wikipedia: existing?.wikipedia ?? [],
    hasEnglishWikipedia: existing?.hasEnglishWikipedia ?? false,
    sitelinks: existing?.sitelinks ?? 0,
    curated: true,
    sourceUrls: c.source_urls,
  };
}

export function mergeWomen(base: NotableWoman[], pubs: Publication[], locate: Locate): NotableWoman[] {
  const added = pubs.filter((p) => p.kind === 'notable_woman');
  if (!added.length) return base;
  const byId = new Map(base.map((w) => [w.id, w]));
  for (const p of added) {
    const w = toWoman(p, p.content, p.content.wikidata_qid ? byId.get(p.content.wikidata_qid) : undefined, locate);
    if (w) byId.set(w.id, w);
  }
  return [...byId.values()];
}

/** Later corrections win. One older than the dataset's own year is ignored: newer data has replaced it. */
export function applyCorrections(layer: IndicatorLayer, pubs: Publication[]): IndicatorLayer {
  const values = { ...layer.values };
  let added = 0;
  let changed = false;
  for (const p of pubs) {
    if (p.kind !== 'indicator_correction' || p.content.indicator_id !== layer.id) continue;
    const old = values[p.iso3];
    if (old && !old.corrected && p.content.year < old.year) continue;
    if (!old) added++;
    values[p.iso3] = {
      value: Number(p.content.value), year: p.content.year,
      source: 'Reviewed contribution', sourceUrl: p.content.source_url, corrected: true,
    };
    changed = true;
  }
  if (!changed) return layer;
  const years = Object.values(values).map((v) => v.year);
  const c = layer.coverage;
  return {
    ...layer,
    values,
    coverage: {
      ...c, countries: c.countries + added, onGlobe: c.onGlobe + added,
      minYear: Math.min(...years), maxYear: Math.max(...years),
    },
  };
}
