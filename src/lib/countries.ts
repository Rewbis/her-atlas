import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';

export interface CountryProps {
  /** ISO 3166-1 alpha-3 code, or Natural Earth ADM0_A3 when isIso is false. */
  iso3: string;
  /** False for territories without an ISO code (e.g. Kosovo); never join these to ISO3 data. */
  isIso: boolean;
  name: string;
  nameLong: string;
  labelLat: number;
  labelLng: number;
}

export type CountryFeature = Feature<Polygon | MultiPolygon, CountryProps>;

export async function loadCountries(): Promise<CountryFeature[]> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/countries.geojson`);
  if (!res.ok) throw new Error(`Could not load country shapes (HTTP ${res.status})`);
  const fc = (await res.json()) as FeatureCollection<Polygon | MultiPolygon, CountryProps>;
  return fc.features as CountryFeature[];
}
