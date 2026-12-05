import { useEffect, useState } from 'react';
import GlobeView from './components/GlobeView';
import { loadCountries, type CountryFeature } from './lib/countries';

export default function App() {
  const [countries, setCountries] = useState<CountryFeature[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CountryFeature | null>(null);

  useEffect(() => {
    loadCountries().then(setCountries, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Her Atlas</h1>
        <p className="tagline">Women's position, achievements and struggles around the world</p>
      </header>

      <main className="app-main">
        {error ? (
          <p role="alert" className="error">{error}</p>
        ) : (
          <GlobeView
            countries={countries}
            selectedIso3={selected?.properties.iso3 ?? null}
            onSelect={setSelected}
          />
        )}

        {selected && (
          <aside className="country-panel" aria-labelledby="country-panel-title">
            <button
              type="button"
              className="close"
              onClick={() => setSelected(null)}
              aria-label="Close country panel"
            >
              ×
            </button>
            <h2 id="country-panel-title">{selected.properties.nameLong}</h2>
            <p className="muted">
              {selected.properties.isIso ? 'ISO3' : 'Code (not ISO)'}: {selected.properties.iso3}
            </p>
            <p className="muted">Indicators, notable women and testimonies are added in later milestones.</p>
          </aside>
        )}
      </main>

      <footer className="app-footer">
        <span>Borders: Natural Earth (public domain). They don't imply any position on disputed territory.</span>
      </footer>
    </div>
  );
}
