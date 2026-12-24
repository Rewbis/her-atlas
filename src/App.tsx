import { useCallback, useEffect, useMemo, useState } from 'react';
import GlobeView, { type FillFn } from './components/GlobeView';
import Controls from './components/Controls';
import Legend from './components/Legend';
import CountryPanel, { type LoadedLayer } from './components/CountryPanel';
import WomanCard from './components/WomanCard';
import { loadCountries, type CountryFeature } from './lib/countries';
import {
  loadCountryNames, loadIndicator, loadIndicatorIndex, loadTestimonies, loadWomen,
  type IndicatorLayer, type IndicatorMeta, type NotableWoman, type Testimony,
} from './lib/data';
import { applyCorrections, loadPublications, loadSupportServices, mergeWomen, publishedTestimonies, type Publication, type SupportService } from './lib/publications';
import { buildScale } from './lib/scale';
import { makeYearScale } from './lib/yearScale';

// Open on a layer about representation rather than violence; the violence
// layers carry content notes and are one click away.
const DEFAULT_LAYER = 'women-in-parliament';
const NEUTRAL_LAND = '#b9c4d0';

type Selection = { kind: 'country'; iso3: string } | { kind: 'woman'; id: string } | null;

export default function App() {
  const [countries, setCountries] = useState<CountryFeature[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [layerIndex, setLayerIndex] = useState<IndicatorMeta[]>([]);
  const [baseLayers, setBaseLayers] = useState<IndicatorLayer[]>([]);
  const [baseWomen, setBaseWomen] = useState<NotableWoman[]>([]);
  const [placeholders, setPlaceholders] = useState<Testimony[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [support, setSupport] = useState<SupportService[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const [layerId, setLayerId] = useState<string | null>(DEFAULT_LAYER);
  const [showWomen, setShowWomen] = useState(true);
  const [yearRange, setYearRange] = useState<[number, number] | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null);
  // Controls start collapsed on phones so the globe stays visible.
  const [optionsOpen, setOptionsOpen] = useState(() => !window.matchMedia('(max-width: 600px)').matches);

  // ---------- Loading ----------
  useEffect(() => {
    const warn = (e: Error) => setWarnings((w) => [...w, e.message]);
    loadCountries().then(setCountries, (e: Error) => setFatal(e.message));
    loadCountryNames().then(setNames, warn);
    loadIndicatorIndex().then(async (index) => {
      setLayerIndex(index);
      const loaded = await Promise.all(index.map((m) => loadIndicator(m.id).catch((e: Error) => { warn(e); return null; })));
      setBaseLayers(loaded.filter((l) => l !== null));
    }, warn);
    loadWomen().then(setBaseWomen, warn);
    loadTestimonies().then(setPlaceholders, warn);
    loadPublications().then(setPublications, warn);
    loadSupportServices().then(setSupport, warn);
  }, []);

  // ---------- Derived data ----------
  const featureByIso = useMemo(() => new Map(countries.map((c) => [c.properties.iso3, c])), [countries]);
  const countryName = useCallback(
    (iso3: string) => featureByIso.get(iso3)?.properties.nameLong ?? names[iso3] ?? iso3,
    [featureByIso, names],
  );

  // Published contributions are laid over the static data.
  const layers = useMemo(() => {
    const map: Record<string, LoadedLayer> = {};
    for (const base of baseLayers) {
      const layer = applyCorrections(base, publications);
      map[layer.id] = { layer, scale: buildScale(layer) };
    }
    return map;
  }, [baseLayers, publications]);
  const women = useMemo(() => mergeWomen(baseWomen, publications, (iso3) => {
    const p = featureByIso.get(iso3)?.properties;
    return p ? { lat: p.labelLat, lng: p.labelLng } : null;
  }), [baseWomen, publications, featureByIso]);
  const testimonies = useMemo(() => {
    const real = publishedTestimonies(publications);
    return real.length ? real : placeholders;
  }, [publications, placeholders]);

  const yearScale = useMemo(() => {
    const years = women.map((w) => w.born).filter((y): y is number => y != null);
    return years.length ? makeYearScale(Math.min(...years), Math.max(...years)) : null;
  }, [women]);
  const range = useMemo<[number, number]>(() => yearRange ?? [0, yearScale?.max ?? 0], [yearRange, yearScale]);

  const filteredWomen = useMemo(() => {
    if (!yearScale) return women;
    const [from, to] = range;
    if (from === 0 && to === yearScale.max) return women; // full range: include unknown birth years
    const lo = yearScale.toYear(from);
    const hi = yearScale.toYear(to);
    return women.filter((w) => w.born != null && w.born >= lo && w.born <= hi);
  }, [women, yearScale, range]);

  const womenByCountry = useMemo(() => {
    const m = new Map<string, NotableWoman[]>();
    for (const w of women) for (const c of w.countries) (m.get(c) ?? m.set(c, []).get(c)!).push(w);
    return m;
  }, [women]);
  const filteredIds = useMemo(() => new Set(filteredWomen.map((w) => w.id)), [filteredWomen]);

  const active = layerId ? layers[layerId] : undefined;

  const fill: FillFn = useCallback(
    (iso3) => {
      if (!layerId) return NEUTRAL_LAND;
      if (!active) return NEUTRAL_LAND; // still loading
      const v = active.layer.values[iso3];
      return v ? active.scale.colourFor(v.value) : null;
    },
    [layerId, active],
  );

  const describe = useCallback(
    (iso3: string) => {
      if (!active) return '';
      const v = active.layer.values[iso3];
      return v ? `${active.layer.title}: ${active.scale.format(v.value)} (${v.year})` : `${active.layer.title}: no data`;
    },
    [active],
  );

  // ---------- Selection ----------
  const selectCountry = useCallback(
    (iso3: string) => {
      setSelection({ kind: 'country', iso3 });
      const f = featureByIso.get(iso3);
      if (f) setFocus({ lat: f.properties.labelLat, lng: f.properties.labelLng });
    },
    [featureByIso],
  );

  const selectWoman = useCallback((w: NotableWoman) => {
    setSelection({ kind: 'woman', id: w.id });
    setFocus({ lat: w.lat, lng: w.lng });
  }, []);

  const close = useCallback(() => setSelection(null), []);
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, close]);

  const selectedIso3 = selection?.kind === 'country' ? selection.iso3 : null;
  const selectedWoman = selection?.kind === 'woman' ? women.find((w) => w.id === selection.id) ?? null : null;
  const panelLayers = layerIndex.map((m) => layers[m.id]).filter(Boolean);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Her Atlas</h1>
        <p className="tagline">Women's position, achievements and struggles around the world</p>
      </header>

      <main className="app-main">
        {fatal ? (
          <p role="alert" className="error">{fatal}</p>
        ) : (
          <GlobeView
            countries={countries}
            fill={fill}
            describe={describe}
            selectedIso3={selectedIso3}
            onSelectCountry={selectCountry}
            focus={focus}
            women={showWomen ? filteredWomen : []}
            highlightedWomanId={selectedWoman?.id ?? null}
            onSelectWoman={selectWoman}
          />
        )}

        <div className="overlay-left">
          <button
            type="button"
            className="options-toggle"
            aria-expanded={optionsOpen}
            aria-controls="map-options"
            onClick={() => setOptionsOpen((o) => !o)}
          >
            {optionsOpen ? 'Hide map options' : 'Map options'}
          </button>
          <div id="map-options" className="map-options" hidden={!optionsOpen}>
          <Controls
            layers={layerIndex}
            layerId={layerId}
            onLayerChange={setLayerId}
            showWomen={showWomen}
            onShowWomenChange={setShowWomen}
            yearScale={yearScale}
            yearRange={range}
            onYearRangeChange={setYearRange}
            womenShown={filteredWomen.length}
            womenTotal={women.length}
          />
          {active && <Legend layer={active.layer} scale={active.scale} />}
          </div>
          {warnings.length > 0 && (
            <p role="status" className="error small">Some data could not be loaded: {warnings.join('; ')}</p>
          )}
        </div>

        {selection && (
          <aside className="country-panel" aria-labelledby="panel-title">
            <button type="button" className="close" onClick={close} aria-label="Close panel">×</button>
            {selectedIso3 && (
              <CountryPanel
                iso3={selectedIso3}
                name={countryName(selectedIso3)}
                layers={panelLayers}
                women={(womenByCountry.get(selectedIso3) ?? []).filter((w) => filteredIds.has(w.id))}
                womenTotal={womenByCountry.get(selectedIso3)?.length ?? 0}
                testimonies={testimonies.filter((t) => t.iso3 === selectedIso3)}
                support={support.filter((s) => s.iso3 === selectedIso3)}
                countryName={countryName}
                onSelectCountry={selectCountry}
              />
            )}
            {selectedWoman && (
              <>
                <p className="muted small" id="panel-title">Notable woman</p>
                <WomanCard
                  woman={selectedWoman}
                  countryName={countryName}
                  onSelectCountry={selectCountry}
                  headingLevel="h2"
                />
              </>
            )}
          </aside>
        )}
      </main>

      <footer className="app-footer">
        <span>
          Borders: Natural Earth (public domain); they don't imply any position on disputed territory.
          Notable women: Wikidata (CC0). Indicator sources are named in each legend.{' '}
          <a href="/contribute.html">Contributor sign-in</a>
        </span>
      </footer>
    </div>
  );
}
