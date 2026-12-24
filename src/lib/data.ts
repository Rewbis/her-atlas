// Loaders and types for the static JSON built by /scripts (see scripts/SOURCES.md).

const base = import.meta.env.BASE_URL;

async function getJson<T>(path: string, what: string): Promise<T> {
  const res = await fetch(`${base}data/${path}`);
  if (!res.ok) throw new Error(`Could not load ${what} (HTTP ${res.status})`);
  return (await res.json()) as T;
}

/** Memoise a loader so each file is fetched once per page load. */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= fn().catch((e) => { p = undefined; throw e; }));
}

// ---------- Indicators ----------

export type IndicatorKind = 'percent' | 'boolean' | 'score';

export interface IndicatorSource {
  short: string;
  publisher: string;
  url: string;
  endpoint: string;
  licence: string;
  citation?: string;
  retrieved: string;
}

export interface IndicatorMeta {
  id: string;
  title: string;
  description: string;
  note?: string;
  unit: string;
  kind: IndicatorKind;
  higherIsWorse: boolean;
  contentNote: boolean;
  source: IndicatorSource;
  coverage: {
    countries: number;
    onGlobe: number;
    noPolygon: string[];
    minYear: number;
    maxYear: number;
  };
}

export interface IndicatorValue {
  value: number;
  year: number;
  low?: number;
  high?: number;
  source: string;
  sourceUrl: string;
  /** True when a reviewed contribution replaced the dataset's figure. */
  corrected?: boolean;
}

export interface IndicatorLayer extends IndicatorMeta {
  values: Record<string, IndicatorValue>;
}

export const loadIndicatorIndex = once(() => getJson<IndicatorMeta[]>('indicators/index.json', 'the indicator list'));

const layerCache = new Map<string, Promise<IndicatorLayer>>();
export function loadIndicator(id: string): Promise<IndicatorLayer> {
  if (!/^[a-z0-9-]+$/.test(id)) return Promise.reject(new Error('Bad indicator id'));
  let p = layerCache.get(id);
  if (!p) {
    p = getJson<IndicatorLayer>(`indicators/${id}.json`, `indicator “${id}”`);
    p.catch(() => layerCache.delete(id));
    layerCache.set(id, p);
  }
  return p;
}

// ---------- Country names (covers small states with no globe polygon) ----------

export const loadCountryNames = once(() => getJson<Record<string, string>>('country-names.json', 'country names'));

// ---------- Notable women (Wikidata, CC0) ----------

export interface WikipediaLink {
  lang: string;
  title: string;
  url: string;
}

export interface NotableWoman {
  id: string; // Wikidata QID
  name: string;
  nameLang: string | null;
  description: string | null;
  born: number | null; // negative = BCE
  died: number | null;
  /** Every country containing the recorded birthplace; none is primary. */
  countries: string[];
  place: string | null;
  lat: number;
  lng: number;
  approxLocation: boolean;
  occupations: string[];
  wikipedia: WikipediaLink[];
  hasEnglishWikipedia: boolean;
  sitelinks: number;
  curated: boolean;
  /** Sources given by the contributor, for entries added through review. */
  sourceUrls?: string[];
}

interface WomenFile {
  generated: string;
  women: NotableWoman[];
}

export const loadWomen = once(async () => (await getJson<WomenFile>('notable-women.json', 'notable women')).women);

// ---------- Testimonies ----------
// Real testimonies come from the database (see publications.ts). Until the first
// one is published, clearly labelled PLACEHOLDER examples are shown instead.
// No real testimony is ever stored in this repo.

export interface TestimonyMedia {
  id: string;
  kind: 'audio' | 'image' | 'video';
  url: string;
  alt: string | null;
}

export interface Testimony {
  id: string;
  iso3: string;
  title: string;
  body: string;
  language: string;
  attribution: string; // pseudonym or "Anonymous"; never a real name unless consented
  contentNotes: string[];
  placeholder: boolean;
  media?: TestimonyMedia[];
  translationEn?: string | null;
  translatedBy?: string | null;
}

export const loadTestimonies = once(async () =>
  (await getJson<{ testimonies: Testimony[] }>('testimonies.placeholder.json', 'testimonies')).testimonies,
);

// ---------- Formatting ----------

export function formatYear(y: number | null): string {
  if (y == null) return '?';
  return y < 0 ? `${-y} BCE` : String(y);
}

export function formatLifespan(born: number | null, died: number | null): string {
  if (born == null && died == null) return '';
  if (died == null) return `b. ${formatYear(born)}`;
  // Same year for both usually means Wikidata only knows the century or era.
  if (born === died) return `c. ${formatYear(born)}`;
  return `${formatYear(born)}–${formatYear(died)}`;
}
